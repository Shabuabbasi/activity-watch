// Menu-bar status item for the Sterlings Works agent.
//
// argv[1] = absolute path to session-status.json (written by the Python agent).
// Sign out writes logout-request next to that file; the agent loop consumes it.
//
// Build:
//   swiftc -O -o bin/macos-status-menu macos_status_menu.swift \
//     -framework AppKit -framework Foundation

import AppKit
import Foundation

let statusPath = CommandLine.arguments.count > 1
    ? CommandLine.arguments[1]
    : NSString(string: "~").expandingTildeInPath
        + "/Library/Application Support/SterlingsWorks/session-status.json"

let logoutPath = (statusPath as NSString).deletingLastPathComponent + "/logout-request"

final class StatusController: NSObject {
    private let item = NSStatusBar.system.statusItem(withLength: NSStatusItem.variableLength)
    private var timer: Timer?

    override init() {
        super.init()
        if let button = item.button {
            button.title = "SW"
            button.toolTip = "Sterlings Works"
        }
        rebuildMenu(status: readStatus())
        timer = Timer.scheduledTimer(withTimeInterval: 2.0, repeats: true) { [weak self] _ in
            self?.rebuildMenu(status: self?.readStatus() ?? [:])
        }
    }

    private func readStatus() -> [String: Any] {
        guard let data = try? Data(contentsOf: URL(fileURLWithPath: statusPath)),
              let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any]
        else { return [:] }
        return json
    }

    private func rebuildMenu(status: [String: Any]) {
        let menu = NSMenu()
        let email = (status["userEmail"] as? String) ?? ""
        let name = (status["userName"] as? String) ?? ""
        let signedIn = (status["signedIn"] as? Bool) ?? !email.isEmpty

        if signedIn {
            let label = name.isEmpty ? (email.isEmpty ? "Signed in" : "Signed in as \(email)") : "Signed in as \(name)"
            let header = NSMenuItem(title: label, action: nil, keyEquivalent: "")
            header.isEnabled = false
            menu.addItem(header)
            if !name.isEmpty, !email.isEmpty, name != email {
                let sub = NSMenuItem(title: email, action: nil, keyEquivalent: "")
                sub.isEnabled = false
                menu.addItem(sub)
            }
            menu.addItem(NSMenuItem.separator())

            let signOut = NSMenuItem(
                title: "Sign out",
                action: #selector(signOut),
                keyEquivalent: ""
            )
            signOut.target = self
            menu.addItem(signOut)
        } else {
            let waiting = NSMenuItem(title: "Waiting for sign in…", action: nil, keyEquivalent: "")
            waiting.isEnabled = false
            menu.addItem(waiting)
        }

        let dashboard = (status["dashboardUrl"] as? String) ?? ""
        if !dashboard.isEmpty {
            menu.addItem(NSMenuItem.separator())
            let openDash = NSMenuItem(
                title: "Open Dashboard",
                action: #selector(openDashboard(_:)),
                keyEquivalent: ""
            )
            openDash.target = self
            openDash.representedObject = dashboard
            menu.addItem(openDash)
        }

        item.menu = menu
        if let button = item.button {
            button.toolTip = signedIn
                ? (email.isEmpty ? "Sterlings Works" : "Sterlings Works — \(email)")
                : "Sterlings Works — not signed in"
        }
    }

    @objc private func signOut() {
        let payload: [String: Any] = ["reason": "status-menu", "at": ISO8601DateFormatter().string(from: Date())]
        if let data = try? JSONSerialization.data(withJSONObject: payload) {
            try? data.write(to: URL(fileURLWithPath: logoutPath), options: .atomic)
        }
    }

    @objc private func openDashboard(_ sender: NSMenuItem) {
        guard let urlString = sender.representedObject as? String,
              let url = URL(string: urlString)
        else { return }
        NSWorkspace.shared.open(url)
    }
}

let app = NSApplication.shared
app.setActivationPolicy(.accessory)
let controller = StatusController()
_ = controller
app.run()
