import Foundation
import Security

/// One non-synchronizable item in this app's Keychain access group.
/// No generic item queries are exposed to web code.
actor PairingStore {
    static let shared: PairingStore = {
        #if DEBUG && targetEnvironment(simulator)
        if let name = ProcessInfo.processInfo.environment["STUDIO_UI_TEST_ID"],
           let id = UUID(uuidString: name) {
            return PairingStore(account: "test-\(id.uuidString)")
        }
        #endif
        return PairingStore(account: "active")
    }()

    private let account: String

    init(account: String) {
        self.account = account
    }

    private var query: [String: Any] {
        [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: "co.atomic47.studystudio.pairing",
            kSecAttrAccount as String: account
        ]
    }

    static func valid(_ value: String) -> Bool {
        let allowed = CharacterSet(charactersIn: "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789")
        return (20...128).contains(value.utf8.count) && value.unicodeScalars.allSatisfy(allowed.contains)
    }

    func get() throws -> String? {
        var request = query
        request[kSecMatchLimit as String] = kSecMatchLimitOne
        request[kSecReturnData as String] = true
        var result: CFTypeRef?
        let status = SecItemCopyMatching(request as CFDictionary, &result)
        if status == errSecItemNotFound { return nil }
        guard status == errSecSuccess, let data = result as? Data,
              let pairing = String(data: data, encoding: .utf8), Self.valid(pairing)
        else { throw StudyError.storage }
        return pairing
    }

    func set(_ value: String?) throws {
        guard let value else {
            let status = SecItemDelete(query as CFDictionary)
            guard status == errSecSuccess || status == errSecItemNotFound else { throw StudyError.storage }
            return
        }
        guard Self.valid(value) else { throw StudyError.invalid }
        let attributes: [String: Any] = [
            kSecAttrAccessible as String: kSecAttrAccessibleWhenUnlockedThisDeviceOnly,
            kSecValueData as String: Data(value.utf8)
        ]
        var status = SecItemUpdate(query as CFDictionary, attributes as CFDictionary)
        if status == errSecItemNotFound {
            let item = query.merging(attributes) { _, new in new }
            status = SecItemAdd(item as CFDictionary, nil)
        }
        guard status == errSecSuccess else { throw StudyError.storage }
    }
}
