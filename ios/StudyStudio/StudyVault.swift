import CryptoKit
import Foundation

/// The v1 format is shared with web/vault.mjs. Keep JSON as UTF-8 text so
/// object key order, Unicode and numbers survive a round trip unchanged.
struct VaultKeys {
    private static let context = "Study Studio vault / 1"
    private static let alphabet = CharacterSet(charactersIn: "0123456789ABCDEFGHJKMNPQRSTVWXYZ")
    static let payloadLimit = 8_388_608
    private let key: SymmetricKey
    let proof: String
    let hash: String

    init(code: String) throws {
        guard code.utf8.count == 26, code.unicodeScalars.allSatisfy(Self.alphabet.contains)
        else { throw StudyError.invalid }
        let root = SymmetricKey(data: Data(code.utf8))
        func derive(_ label: String) -> SymmetricKey {
            HKDF<SHA256>.deriveKey(inputKeyMaterial: root, salt: Data(Self.context.utf8),
                                   info: Data(label.utf8), outputByteCount: 32)
        }
        key = derive("encrypted progress")
        let access = derive("access").withUnsafeBytes { bytes in
            bytes.map { String(format: "%02x", $0) }.joined()
        }
        proof = access
        hash = SHA256.hash(data: Data(access.utf8)).map { String(format: "%02x", $0) }.joined()
    }

    private func associatedData(_ revision: Int) throws -> Data {
        guard (1...9_007_199_254_740_991).contains(revision) else { throw StudyError.invalid }
        return Data("\(Self.context)/\(revision)/\(hash)".utf8)
    }

    // The bridge always lets CryptoKit generate the nonce. Tests supply a
    // deterministic nonce to check byte-for-byte agreement with Web Crypto.
    func seal(_ value: String, revision: Int, nonce: AES.GCM.Nonce? = nil) throws -> String {
        // 20 byte prefix (v1 + base64 nonce + separators), 16 byte GCM tag.
        guard value.utf8.count <= (Self.payloadLimit - 20) / 4 * 3 - 16 else { throw StudyError.tooLarge }
        let box = try AES.GCM.seal(Data(value.utf8), using: key, nonce: nonce,
                                   authenticating: associatedData(revision))
        let iv = box.nonce.withUnsafeBytes { Data($0) }
        guard iv.count == 12 else { throw StudyError.invalid }
        return "v1." + iv.base64EncodedString() + "." + (box.ciphertext + box.tag).base64EncodedString()
    }

    func unseal(_ payload: String, revision: Int) throws -> String {
        let aad = try associatedData(revision)
        guard payload.utf8.count <= Self.payloadLimit else { throw StudyError.invalid }
        let parts = payload.split(separator: ".", maxSplits: 2, omittingEmptySubsequences: false)
        guard parts.count == 3, parts[0] == "v1", parts[1].utf8.count == 16,
              let iv = Data(base64Encoded: String(parts[1])), iv.count == 12,
              let sealed = Data(base64Encoded: String(parts[2])), sealed.count >= 16
        else { throw StudyError.invalid }
        let box = try AES.GCM.SealedBox(nonce: AES.GCM.Nonce(data: iv),
                                        ciphertext: sealed.dropLast(16), tag: sealed.suffix(16))
        let clear = try AES.GCM.open(box, using: key, authenticating: aad)
        guard let value = String(data: clear, encoding: .utf8) else { throw StudyError.invalid }
        return value
    }
}

/// Web code selects a study operation. Host, table, columns, HTTP method and
/// headers are entirely native. There is no general-purpose network bridge.
enum VaultOperation: Sendable {
    case status, read
    case write(revision: Int, payload: String)

    private static let endpoint = "https://cedvrkjawyhcuawtajsh.supabase.co/rest/v1/study_records?select="
    // Same public project identifier as the desktop and web clients.
    private static let publishable = "sb_publishable_kKjei8p8SZprkHgA94bi7A_bNdMslcn"

    func request(keys: VaultKeys) throws -> URLRequest {
        let selection: String
        switch self {
        case .status: selection = "revision,updated_at"
        case .read: selection = "revision,payload,updated_at"
        case .write(let revision, let payload):
            // A write can only carry a genuine encrypted record for this
            // workspace and this exact revision, never an arbitrary body.
            guard (1...Int(Int32.max)).contains(revision),
                  (try? keys.unseal(payload, revision: revision)) != nil else { throw StudyError.invalid }
            selection = "revision,updated_at&revision=eq.\(revision - 1)"
        }
        guard let url = URL(string: Self.endpoint + selection) else { throw StudyError.invalid }
        var result = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 12)
        result.httpShouldHandleCookies = false
        result.setValue(Self.publishable, forHTTPHeaderField: "apikey")
        result.setValue(keys.proof, forHTTPHeaderField: "x-studio-proof")
        result.setValue("application/json", forHTTPHeaderField: "Accept")
        if case .write(let revision, let payload) = self {
            result.httpMethod = "PATCH"
            result.setValue("application/json", forHTTPHeaderField: "Content-Type")
            result.setValue("return=representation", forHTTPHeaderField: "Prefer")
            result.httpBody = try JSONSerialization.data(withJSONObject: ["revision": revision, "payload": payload],
                                                         options: .withoutEscapingSlashes)
        }
        return result
    }
}

final class VaultRedirectPolicy: NSObject, URLSessionTaskDelegate {
    func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
                    newRequest request: URLRequest, completionHandler: @escaping @Sendable (URLRequest?) -> Void) {
        completionHandler(nil)
    }
}

/// Keep encryption, parsing and network IO off the main actor. A private
/// ephemeral session has no cookie, credential or cached response storage.
actor StudyVault {
    typealias Transport = @Sendable (URLRequest) async throws -> (Data, URLResponse)
    private static let session: URLSession = {
        let config = URLSessionConfiguration.ephemeral
        config.httpShouldSetCookies = false
        config.httpCookieStorage = nil
        config.urlCredentialStorage = nil
        config.urlCache = nil
        config.waitsForConnectivity = false
        config.timeoutIntervalForRequest = 12
        config.timeoutIntervalForResource = 12
        return URLSession(configuration: config, delegate: VaultRedirectPolicy(), delegateQueue: nil)
    }()
    private let transport: Transport

    init(transport: Transport? = nil) {
        self.transport = transport ?? { request in try await StudyVault.session.data(for: request) }
    }

    struct Row: Decodable, Sendable {
        let revision: Int
        let updated_at: String
        let payload: String?

        var response: [String: Any] {
            var fields: [String: Any] = ["revision": revision, "updated_at": updated_at]
            if let payload { fields["payload"] = payload }
            return fields
        }
    }

    func seal(code: String, value: String, revision: Int) throws -> String {
        try VaultKeys(code: code).seal(value, revision: revision)
    }

    func unseal(code: String, payload: String, revision: Int) throws -> String {
        try VaultKeys(code: code).unseal(payload, revision: revision)
    }

    func send(_ operation: VaultOperation, code: String) async throws -> [Row] {
        let request = try operation.request(keys: VaultKeys(code: code))
        let (bytes, response) = try await transport(request)
        guard let http = response as? HTTPURLResponse, http.statusCode == 200, http.url == request.url,
              bytes.count <= VaultKeys.payloadLimit + 4096 else { throw URLError(.badServerResponse) }
        let rows = try JSONDecoder().decode([Row].self, from: bytes)
        guard rows.count <= 1 else { throw URLError(.badServerResponse) }
        if let row = rows.first {
            guard (0...Int(Int32.max)).contains(row.revision), row.updated_at.utf8.count <= 128
            else { throw URLError(.badServerResponse) }
            if case .read = operation {
                guard let payload = row.payload, payload.utf8.count <= VaultKeys.payloadLimit
                else { throw URLError(.badServerResponse) }
            } else if row.payload != nil {
                throw URLError(.badServerResponse)
            }
        }
        return rows
    }
}
