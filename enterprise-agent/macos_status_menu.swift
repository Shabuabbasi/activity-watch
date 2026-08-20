// Menu-bar status item for the Sterlings Works / Sterlings Watch agent.
//
// argv[1] = absolute path to session-status.json (written by the Python agent).
// This helper is started unconditionally as soon as the agent starts, whether
// or not an employee is signed in yet, so it is always available as the one
// place to interact with the agent. Sign out writes logout-request next to
// that file; not-signed-in Sign in writes signin-request; Quit writes
// quit-request after confirmation; the agent's ~1s polling loop consumes any
// of them.
//
// When assets/brand.json is present (Sterlings Watch DMG only), the menu uses
// the product name + menu-bar logo and always offers Quit. Without brand.json
// (classic ActivityWatch.dmg), behavior stays: title "SW", Quit gated by
// allowUserQuit from session-status.json.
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
let signinPath = (statusPath as NSString).deletingLastPathComponent + "/signin-request"
let quitPath = (statusPath as NSString).deletingLastPathComponent + "/quit-request"

struct BrandConfig {
    let name: String
    let alwaysQuit: Bool
    let menuLogo: String?

    static let classic = BrandConfig(name: "Sterlings Works", alwaysQuit: false, menuLogo: nil)

    static func load() -> BrandConfig {
        let exe = URL(fileURLWithPath: CommandLine.arguments[0]).resolvingSymlinksInPath()
        let assets = exe.deletingLastPathComponent().deletingLastPathComponent().appendingPathComponent("assets")
        let brandURL = assets.appendingPathComponent("brand.json")
        guard
            let data = try? Data(contentsOf: brandURL),
            let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any]
        else {
            return .classic
        }
        let name = (json["name"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines)
        let logo = json["menuLogo"] as? String
        return BrandConfig(
            name: (name?.isEmpty == false) ? name! : "Sterlings Watch",
            alwaysQuit: (json["alwaysQuit"] as? Bool) ?? true,
            menuLogo: logo
        )
    }

    func logoURL() -> URL? {
        guard let menuLogo, !menuLogo.isEmpty else { return nil }
        let exe = URL(fileURLWithPath: CommandLine.arguments[0]).resolvingSymlinksInPath()
        let url = exe.deletingLastPathComponent()
            .deletingLastPathComponent()
            .appendingPathComponent("assets")
            .appendingPathComponent(menuLogo)
        return FileManager.default.fileExists(atPath: url.path) ? url : nil
    }
}

final class StatusController: NSObject {
    private let item = NSStatusBar.system.statusItem(withLength: NSStatusItem.variableLength)
    private var timer: Timer?
    private let brand = BrandConfig.load()

    override init() {
        super.init()
        applyMenuBarAppearance()
        rebuildMenu(status: readStatus())
        timer = Timer.scheduledTimer(withTimeInterval: 2.0, repeats: true) { [weak self] _ in
            self?.rebuildMenu(status: self?.readStatus() ?? [:])
        }
    }

    private func applyMenuBarAppearance() {
        guard let button = item.button else { return }
        button.toolTip = brand.name
        if let logoURL = brand.logoURL(), let image = NSImage(contentsOf: logoURL) {
            let size = NSSize(width: 18, height: 18)
            image.size = size
            image.isTemplate = false
            button.image = image
            button.imagePosition = .imageOnly
            button.title = ""
        } else {
            button.image = nil
            button.title = "SW"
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
        let allowUserQuit = brand.alwaysQuit || ((status["allowUserQuit"] as? Bool) ?? false)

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
            let waiting = NSMenuItem(title: "Not signed in", action: nil, keyEquivalent: "")
            waiting.isEnabled = false
            menu.addItem(waiting)

            let signIn = NSMenuItem(
                title: "Sign in…",
                action: #selector(signIn),
                keyEquivalent: ""
            )
            signIn.target = self
            menu.addItem(signIn)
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

        if allowUserQuit {
            menu.addItem(NSMenuItem.separator())
            let quitItem = NSMenuItem(
                title: "Quit \(brand.name)…",
                action: #selector(quitAgent),
                keyEquivalent: ""
            )
            quitItem.target = self
            menu.addItem(quitItem)
        }

        item.menu = menu
        if let button = item.button {
            button.toolTip = signedIn
                ? (email.isEmpty ? brand.name : "\(brand.name) — \(email)")
                : "\(brand.name) — not signed in"
        }
    }

    @objc private func signOut() {
        let payload: [String: Any] = ["reason": "status-menu", "at": ISO8601DateFormatter().string(from: Date())]
        if let data = try? JSONSerialization.data(withJSONObject: payload) {
            try? data.write(to: URL(fileURLWithPath: logoutPath), options: .atomic)
        }
    }

    @objc private func signIn() {
        // Manual sign-in always bypasses the agent's automatic-reprompt
        // cooldown, so a click here opens the window right away even if the
        // employee declined a recent automatic prompt.
        let payload: [String: Any] = ["reason": "status-menu", "at": ISO8601DateFormatter().string(from: Date())]
        if let data = try? JSONSerialization.data(withJSONObject: payload) {
            try? data.write(to: URL(fileURLWithPath: signinPath), options: .atomic)
        }
    }

    @objc private func openDashboard(_ sender: NSMenuItem) {
        guard let urlString = sender.representedObject as? String,
              let url = URL(string: urlString)
        else { return }
        NSWorkspace.shared.open(url)
    }

    @objc private func quitAgent() {
        let alert = NSAlert()
        alert.messageText = "Quit \(brand.name)?"
        alert.informativeText =
            "The agent will sign out and stop until you open \(brand.name) again. Tracking modules may keep running until you quit them or log out."
        alert.alertStyle = .warning
        alert.addButton(withTitle: "Quit")
        alert.addButton(withTitle: "Cancel")
        guard alert.runModal() == .alertFirstButtonReturn else { return }

        let payload: [String: Any] = [
            "reason": "status-menu",
            "at": ISO8601DateFormatter().string(from: Date()),
        ]
        if let data = try? JSONSerialization.data(withJSONObject: payload) {
            try? data.write(to: URL(fileURLWithPath: quitPath), options: .atomic)
        }
        NSApp.terminate(nil)
    }
}

let app = NSApplication.shared
app.setActivationPolicy(.accessory)
let controller = StatusController()
_ = controller
app.run()
