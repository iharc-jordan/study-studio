import Foundation
import WebKit

/// Only the app's own origin can obtain bundled resources or use the bridge.
enum BundledSite {
    static let start = URL(string: "studio://local/")!

    static let contentPolicy = [
        "default-src 'none'",
        "script-src 'self' studio:",
        "style-src 'self' studio: 'unsafe-inline'",
        "img-src 'self' studio: data: blob:",
        "media-src 'self' studio: data: blob:",
        "font-src 'self' studio:",
        "connect-src 'self' studio:",
        "manifest-src 'self' studio:",
        "frame-ancestors 'none'",
        "base-uri 'none'",
        "form-action 'none'"
    ].joined(separator: "; ")

    private static let mimeTypes = [
        "html": "text/html; charset=utf-8",
        "js": "text/javascript; charset=utf-8",
        "mjs": "text/javascript; charset=utf-8",
        "json": "application/json; charset=utf-8",
        "webmanifest": "application/manifest+json",
        "css": "text/css; charset=utf-8",
        "txt": "text/plain; charset=utf-8",
        "svg": "image/svg+xml",
        "png": "image/png",
        "jpg": "image/jpeg",
        "jpeg": "image/jpeg",
        "ico": "image/x-icon",
        "webp": "image/webp",
        "woff": "font/woff",
        "woff2": "font/woff2",
        "ttf": "font/ttf",
        "wav": "audio/wav",
        "mp3": "audio/mpeg",
        "m4a": "audio/mp4",
        "aac": "audio/aac"
    ]

    static func isEntry(_ url: URL?) -> Bool {
        guard let url else { return false }
        return path(url) == "index.html"
    }

    static func isReference(_ url: URL) -> Bool {
        url.scheme == "https" && url.host?.isEmpty == false
            && url.user == nil && url.password == nil
    }

    static func path(_ url: URL) -> String? {
        guard let parts = URLComponents(url: url, resolvingAgainstBaseURL: false),
              parts.scheme == start.scheme, parts.host == start.host,
              parts.user == nil, parts.password == nil, parts.port == nil
        else { return nil }
        let path = parts.percentEncodedPath
        if path.isEmpty || path == "/" { return "index.html" }
        guard path.first == "/" else { return nil }
        let components = path.dropFirst().split(separator: "/", omittingEmptySubsequences: false)
        let characters = CharacterSet(charactersIn: "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_-.")
        guard components.allSatisfy({ !$0.isEmpty && $0.first != "." &&
            $0.unicodeScalars.allSatisfy(characters.contains)
        }) else { return nil }
        return components.joined(separator: "/")
    }

    static func asset(_ url: URL, in directory: URL) -> (file: URL, type: String)? {
        guard let relativePath = path(url) else { return nil }
        let root = directory.standardizedFileURL.resolvingSymlinksInPath()
        let file = root.appendingPathComponent(relativePath).standardizedFileURL.resolvingSymlinksInPath()
        guard file.pathComponents.count > root.pathComponents.count,
              file.pathComponents.starts(with: root.pathComponents),
              FileManager.default.fileExists(atPath: file.path),
              let type = mimeTypes[file.pathExtension.lowercased()]
        else { return nil }
        return (file, type)
    }

    /// Media probes often request just the first two bytes before playback.
    static func byteRange(_ header: String, length: Int) -> Range<Int>? {
        guard length > 0, header.hasPrefix("bytes=") else { return nil }
        let ends = header.dropFirst(6).split(separator: "-", omittingEmptySubsequences: false)
        guard ends.count == 2 else { return nil }
        if ends[0].isEmpty {
            guard let amount = Int(ends[1]), amount > 0 else { return nil }
            return max(0, length - amount)..<length
        }
        guard let start = Int(ends[0]), (0..<length).contains(start) else { return nil }
        if ends[1].isEmpty { return start..<length }
        guard let end = Int(ends[1]), end >= start else { return nil }
        return start..<(min(end, length - 1) + 1)
    }
}

@MainActor
final class BundledSiteHandler: NSObject, WKURLSchemeHandler {
    private let directory = Bundle.main.resourceURL?.appendingPathComponent("web", isDirectory: true)

    func webView(_ webView: WKWebView, start task: WKURLSchemeTask) {
        let request = task.request
        let method = request.httpMethod ?? "GET"
        guard let url = request.url, method == "GET" || method == "HEAD", let directory,
              let asset = BundledSite.asset(url, in: directory),
              let bytes = try? Data(contentsOf: asset.file, options: .mappedIfSafe)
        else {
            task.didFailWithError(URLError(.fileDoesNotExist))
            return
        }

        var headers = [
            "Content-Security-Policy": BundledSite.contentPolicy,
            "Content-Type": asset.type,
            "X-Content-Type-Options": "nosniff",
            "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
            "Referrer-Policy": "no-referrer",
            "Cache-Control": "no-store",
            "Accept-Ranges": "bytes"
        ]
        var status = 200
        var range = 0..<bytes.count
        if let header = request.value(forHTTPHeaderField: "Range") {
            if let subset = BundledSite.byteRange(header, length: bytes.count) {
                status = 206
                range = subset
                headers["Content-Range"] = "bytes \(subset.lowerBound)-\(subset.upperBound - 1)/\(bytes.count)"
            } else {
                status = 416
                range = 0..<0
                headers["Content-Range"] = "bytes */\(bytes.count)"
            }
        }
        headers["Content-Length"] = "\(range.count)"
        guard let response = HTTPURLResponse(url: url, statusCode: status, httpVersion: "HTTP/1.1", headerFields: headers)
        else {
            task.didFailWithError(URLError(.badServerResponse))
            return
        }
        task.didReceive(response)
        if method != "HEAD", !range.isEmpty {
            task.didReceive(status == 206 ? bytes.subdata(in: range) : bytes)
        }
        task.didFinish()
    }

    func webView(_ webView: WKWebView, stop task: WKURLSchemeTask) {
        // All responses complete inline on the main actor. No pending callbacks.
    }
}
