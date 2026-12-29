import Foundation
import UserNotifications

/// The pending request is the source of truth, including after a restart.
@MainActor
final class StudyReminder {
    private static let identifier = "study-studio-daily"
    private let center = UNUserNotificationCenter.current()
    private var changing = false

    static func request(hour: Int, minute: Int) throws -> UNNotificationRequest {
        guard (0..<24).contains(hour), (0..<60).contains(minute) else { throw StudyError.invalid }
        let content = UNMutableNotificationContent()
        content.title = "Study Studio"
        content.body = "Ready for a short practice session?"
        content.sound = .default
        let time = DateComponents(hour: hour, minute: minute)
        let trigger = UNCalendarNotificationTrigger(dateMatching: time, repeats: true)
        return UNNotificationRequest(identifier: identifier, content: content, trigger: trigger)
    }

    func current() async -> [String: Any] {
        let settings = await center.notificationSettings()
        let permission: String
        switch settings.authorizationStatus {
        case .authorized, .provisional, .ephemeral: permission = "granted"
        case .denied: permission = "denied"
        default: permission = "unknown"
        }
        let requests = await center.pendingNotificationRequests()
        let trigger = requests.first { $0.identifier == Self.identifier }?.trigger as? UNCalendarNotificationTrigger
        return [
            "enabled": trigger != nil && permission == "granted",
            "hour": trigger?.dateComponents.hour ?? 9,
            "minute": trigger?.dateComponents.minute ?? 0,
            "permission": permission
        ]
    }

    func set(enabled: Bool, hour: Int, minute: Int) async throws -> [String: Any] {
        guard !changing else { throw StudyError.busy }
        changing = true
        defer { changing = false }
        if enabled {
            let request = try Self.request(hour: hour, minute: minute)
            guard try await center.requestAuthorization(options: [.alert, .sound]) else {
                throw StudyError.notificationsDisabled
            }
            try await center.add(request)
        } else {
            center.removePendingNotificationRequests(withIdentifiers: [Self.identifier])
            center.removeDeliveredNotifications(withIdentifiers: [Self.identifier])
        }
        return await current()
    }
}
