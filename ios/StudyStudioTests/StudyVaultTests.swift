import CryptoKit
import Foundation
import XCTest
@testable import StudyStudio

/// Synthetic vector from web/vault.mjs in Node. For this fixture only,
/// getRandomValues returned bytes 0 through 11 for the AES-GCM nonce.
enum WebVaultFixture {
    static let code = "0123456789ABCDEFGHJKMNPQRS"
    static let hash = "8d678fb4627061914ca511dd63859722fff12c1e3d1e4b4fc27ae6197d8ae363"
    static let proof = "bafd68a113f98eee7498b55e8418a8383935c506ccdf16c3bb491e32198818c4"
    static let value = #"{"note":"¡Qué tal! 🦜"}"#
    static let payload = "v1.AAECAwQFBgcICQoL.0jBPtgGA6+d3X2kvBIammAKDWkppHlDORaBIkYq+E7HLJ2MMTVrqibNj+g=="
}

final class StudyVaultTests: XCTestCase {
    func testCryptoKitAndWebCryptoInteroperate() throws {
        let keys = try VaultKeys(code: WebVaultFixture.code)
        XCTAssertEqual(keys.hash, WebVaultFixture.hash)
        XCTAssertEqual(keys.proof, WebVaultFixture.proof)
        let nonce = try AES.GCM.Nonce(data: Data(UInt8(0)..<UInt8(12)))
        XCTAssertEqual(try keys.seal(WebVaultFixture.value, revision: 7, nonce: nonce), WebVaultFixture.payload)
        XCTAssertEqual(try keys.unseal(WebVaultFixture.payload, revision: 7), WebVaultFixture.value)
        let fresh = try keys.seal(WebVaultFixture.value, revision: 7)
        XCTAssertNotEqual(fresh, WebVaultFixture.payload)
        XCTAssertEqual(try keys.unseal(fresh, revision: 7), WebVaultFixture.value)
    }

    func testRejectsMalformedRecordsWrongWorkspaceAndReplayedRevision() throws {
        let keys = try VaultKeys(code: WebVaultFixture.code)
        let other = try VaultKeys(code: String(repeating: "A", count: 26))
        XCTAssertThrowsError(try VaultKeys(code: WebVaultFixture.code.lowercased()))
        XCTAssertThrowsError(try VaultKeys(code: String(repeating: "I", count: 26)))
        XCTAssertThrowsError(try keys.seal("{}", revision: 0))
        XCTAssertThrowsError(try keys.seal("{}", revision: 9_007_199_254_740_992))
        XCTAssertThrowsError(try keys.seal(String(repeating: "x", count: 6_291_426), revision: 1)) { error in
            XCTAssertEqual(error as? StudyError, .tooLarge)
        }
        XCTAssertThrowsError(try other.unseal(WebVaultFixture.payload, revision: 7))
        XCTAssertThrowsError(try keys.unseal(WebVaultFixture.payload, revision: 6))
        for invalid in ["", "v1...bad", "v1.AAECAwQFBgcICQoL.AA==", WebVaultFixture.payload + ".",
                        WebVaultFixture.payload.replacingOccurrences(of: "v1.", with: "v2.")] {
            XCTAssertThrowsError(try keys.unseal(invalid, revision: 7))
        }
    }

    func testFixedRoutesFieldsAndConditionalPatch() throws {
        let keys = try VaultKeys(code: WebVaultFixture.code)
        let status = try VaultOperation.status.request(keys: keys)
        let read = try VaultOperation.read.request(keys: keys)
        let write = try VaultOperation.write(revision: 7, payload: WebVaultFixture.payload).request(keys: keys)
        for request in [status, read, write] {
            XCTAssertEqual(request.url?.scheme, "https")
            XCTAssertEqual(request.url?.host, "cedvrkjawyhcuawtajsh.supabase.co")
            XCTAssertEqual(request.url?.path, "/rest/v1/study_records")
            XCTAssertEqual(request.value(forHTTPHeaderField: "x-studio-proof"), WebVaultFixture.proof)
            XCTAssertTrue(request.value(forHTTPHeaderField: "apikey")?.hasPrefix("sb_publishable_") == true)
            XCTAssertNil(request.value(forHTTPHeaderField: "Authorization"))
            XCTAssertFalse(request.httpShouldHandleCookies)
            XCTAssertEqual(request.cachePolicy, .reloadIgnoringLocalCacheData)
            XCTAssertEqual(request.timeoutInterval, 12)
        }
        XCTAssertEqual(status.httpMethod, "GET")
        XCTAssertEqual(status.url?.query, "select=revision,updated_at")
        XCTAssertNil(status.httpBody)
        XCTAssertEqual(read.httpMethod, "GET")
        XCTAssertEqual(read.url?.query, "select=revision,payload,updated_at")
        XCTAssertNil(read.httpBody)
        XCTAssertEqual(write.httpMethod, "PATCH")
        XCTAssertEqual(write.url?.query, "select=revision,updated_at&revision=eq.6")
        XCTAssertEqual(write.value(forHTTPHeaderField: "Prefer"), "return=representation")
        let body = try XCTUnwrap(write.httpBody)
        let fields = try XCTUnwrap(JSONSerialization.jsonObject(with: body) as? [String: Any])
        XCTAssertEqual(Set(fields.keys), ["revision", "payload"])
        XCTAssertEqual(fields["revision"] as? Int, 7)
        XCTAssertEqual(fields["payload"] as? String, WebVaultFixture.payload)
        XCTAssertThrowsError(try VaultOperation.write(revision: 7, payload: WebVaultFixture.value).request(keys: keys))
        XCTAssertThrowsError(try VaultOperation.write(revision: 8, payload: WebVaultFixture.payload).request(keys: keys))
        XCTAssertFalse(BundledSite.contentPolicy.contains("https:"))
    }

    func testDeclinesRedirectsBeforeRequestIsSent() async throws {
        let session = URLSession(configuration: .ephemeral)
        defer { session.invalidateAndCancel() }
        let initial = try XCTUnwrap(URL(string: "https://example.invalid/from"))
        let destination = try XCTUnwrap(URL(string: "https://other.invalid/to"))
        let task = session.dataTask(with: initial) // Never resumed.
        let response = try XCTUnwrap(HTTPURLResponse(url: initial, statusCode: 307, httpVersion: nil, headerFields: nil))
        let redirect: URLRequest? = await withCheckedContinuation { continuation in
            VaultRedirectPolicy().urlSession(session, task: task, willPerformHTTPRedirection: response,
                                             newRequest: URLRequest(url: destination)) { forwarded in
                continuation.resume(returning: forwarded)
            }
        }
        XCTAssertNil(redirect)
    }

    func testRefusesBadResponseAndMultipleRows() async throws {
        let row = #"{"revision":1,"updated_at":"2026-12-29T00:00:00Z"}"#
        for (status, json) in [(307, "[]"), (403, "[]"), (200, "[\(row),\(row)]"), (200, "{}")] {
            let vault = StudyVault { request in
                let response = HTTPURLResponse(url: request.url!, statusCode: status, httpVersion: nil, headerFields: nil)!
                return (Data(json.utf8), response)
            }
            do {
                _ = try await vault.send(.status, code: WebVaultFixture.code)
                XCTFail("Unexpected remote data was accepted.")
            } catch {}
        }
    }
}

/// The real WKWebView uses this isolated row instead of opening a connection.
actor SimulatedVault {
    private var revision = 0
    private var payload: String?

    func respond(to request: URLRequest) throws -> (Data, URLResponse) {
        guard let url = request.url,
              request.value(forHTTPHeaderField: "x-studio-proof") == WebVaultFixture.proof,
              let response = HTTPURLResponse(url: url, statusCode: 200, httpVersion: nil, headerFields: nil)
        else { throw URLError(.badURL) }
        if request.httpMethod == "PATCH" {
            guard url.query == "select=revision,updated_at&revision=eq.\(revision)" else {
                return (Data("[]".utf8), response)
            }
            guard let body = request.httpBody,
                  let fields = try JSONSerialization.jsonObject(with: body) as? [String: Any],
                  fields["revision"] as? Int == revision + 1,
                  let next = fields["payload"] as? String else { throw URLError(.badServerResponse) }
            payload = next
            revision += 1
        }
        var row: [String: Any] = ["revision": revision, "updated_at": "2026-12-29T00:00:00Z"]
        if url.query == "select=revision,payload,updated_at" { row["payload"] = payload }
        return (try JSONSerialization.data(withJSONObject: [row]), response)
    }
}
