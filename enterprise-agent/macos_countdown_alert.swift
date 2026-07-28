import AppKit
import Foundation

guard CommandLine.arguments.count > 1,
      let payloadData = Data(base64Encoded: CommandLine.arguments[1]),
      let json = try? JSONSerialization.jsonObject(with: payloadData) as? [String: Any],
      let title = json["title"] as? String,
      let message = json["message"] as? String,
      let buttons = json["buttons"] as? [String],
      let defaultButton = (json["defaultButton"] as? String) ?? buttons.last,
      let timeout = json["timeout"] as? Int,
      let showCountdown = json["showCountdown"] as? Bool
else {
    fputs("dismissed:true\n", stderr)
    exit(2)
}

final class PremiumActivityDialog: NSObject, NSWindowDelegate {
    private let panel: NSPanel
    private let titleLabel = NSTextField(labelWithString: "")
    private let messageLabel = NSTextField(wrappingLabelWithString: "")
    private let countdownValueLabel = NSTextField(labelWithString: "")
    private let countdownHintLabel = NSTextField(labelWithString: "")
    private let progress = NSProgressIndicator()
    private let buttonRow = NSStackView()

    private let showCountdown: Bool
    private let totalSeconds: Int
    private var remaining: Int
    private var timedOut = false
    private var closed = false
    private var selectedButton: String?
    private var timer: Timer?
    private var modalSession: NSApplication.ModalSession?

    init(title: String, message: String, buttons: [String], defaultButton: String, timeout: Int, showCountdown: Bool) {
        self.showCountdown = showCountdown
        self.totalSeconds = max(0, timeout)
        self.remaining = max(0, timeout)

        let contentWidth: CGFloat = 420
        let contentHeight: CGFloat = showCountdown ? 268 : 210
        panel = NSPanel(
            contentRect: NSRect(x: 0, y: 0, width: contentWidth, height: contentHeight),
            styleMask: [.titled, .fullSizeContentView, .nonactivatingPanel],
            backing: .buffered,
            defer: false
        )
        super.init()

        configurePanel()
        buildContent(title: title, message: message, buttons: buttons, defaultButton: defaultButton)
        refreshCountdown(animated: false)
    }

    private func configurePanel() {
        panel.title = ""
        panel.titleVisibility = .hidden
        panel.titlebarAppearsTransparent = true
        panel.isMovableByWindowBackground = true
        panel.isFloatingPanel = true
        panel.level = .floating
        panel.hidesOnDeactivate = false
        panel.becomesKeyOnlyIfNeeded = false
        panel.collectionBehavior = [.moveToActiveSpace, .fullScreenAuxiliary]
        panel.isOpaque = false
        panel.backgroundColor = .clear
        panel.hasShadow = true
        panel.delegate = self
        panel.center()
    }

    private func buildContent(title: String, message: String, buttons: [String], defaultButton: String) {
        let root = NSView(frame: .zero)
        root.wantsLayer = true

        let effect = NSVisualEffectView(frame: .zero)
        effect.material = .hudWindow
        effect.blendingMode = .behindWindow
        effect.state = .active
        effect.wantsLayer = true
        effect.layer?.cornerRadius = 18
        effect.translatesAutoresizingMaskIntoConstraints = false
        root.addSubview(effect)

        let card = NSView(frame: .zero)
        card.wantsLayer = true
        card.layer?.cornerRadius = 18
        card.layer?.borderWidth = 1
        card.layer?.borderColor = NSColor.white.withAlphaComponent(0.12).cgColor
        card.translatesAutoresizingMaskIntoConstraints = false
        effect.addSubview(card)

        let icon = makeIconView()
        icon.translatesAutoresizingMaskIntoConstraints = false

        titleLabel.stringValue = title
        titleLabel.font = NSFont.systemFont(ofSize: 20, weight: .semibold)
        titleLabel.textColor = .labelColor
        titleLabel.alignment = .center
        titleLabel.translatesAutoresizingMaskIntoConstraints = false

        messageLabel.stringValue = message.replacingOccurrences(of: "\\n", with: "\n")
        messageLabel.font = NSFont.systemFont(ofSize: 13, weight: .regular)
        messageLabel.textColor = .secondaryLabelColor
        messageLabel.alignment = .center
        messageLabel.maximumNumberOfLines = 4
        messageLabel.translatesAutoresizingMaskIntoConstraints = false

        countdownValueLabel.font = NSFont.monospacedDigitSystemFont(ofSize: 42, weight: .medium)
        countdownValueLabel.textColor = .labelColor
        countdownValueLabel.alignment = .center
        countdownValueLabel.translatesAutoresizingMaskIntoConstraints = false
        countdownValueLabel.isHidden = !showCountdown

        countdownHintLabel.font = NSFont.systemFont(ofSize: 12, weight: .medium)
        countdownHintLabel.textColor = .tertiaryLabelColor
        countdownHintLabel.alignment = .center
        countdownHintLabel.translatesAutoresizingMaskIntoConstraints = false
        countdownHintLabel.isHidden = !showCountdown

        progress.isIndeterminate = false
        progress.minValue = 0
        progress.maxValue = Double(max(totalSeconds, 1))
        progress.doubleValue = Double(remaining)
        progress.controlSize = .small
        progress.style = .bar
        progress.translatesAutoresizingMaskIntoConstraints = false
        progress.isHidden = !showCountdown

        buttonRow.orientation = .horizontal
        buttonRow.alignment = .centerY
        buttonRow.spacing = 10
        buttonRow.distribution = .fillEqually
        buttonRow.translatesAutoresizingMaskIntoConstraints = false

        for label in buttons {
            let button = makeButton(title: label, isPrimary: label == defaultButton)
            button.target = self
            button.action = #selector(buttonClicked(_:))
            buttonRow.addArrangedSubview(button)
        }

        card.addSubview(icon)
        card.addSubview(titleLabel)
        card.addSubview(messageLabel)
        card.addSubview(countdownValueLabel)
        card.addSubview(countdownHintLabel)
        card.addSubview(progress)
        card.addSubview(buttonRow)

        NSLayoutConstraint.activate([
            effect.leadingAnchor.constraint(equalTo: root.leadingAnchor),
            effect.trailingAnchor.constraint(equalTo: root.trailingAnchor),
            effect.topAnchor.constraint(equalTo: root.topAnchor),
            effect.bottomAnchor.constraint(equalTo: root.bottomAnchor),

            card.leadingAnchor.constraint(equalTo: effect.leadingAnchor),
            card.trailingAnchor.constraint(equalTo: effect.trailingAnchor),
            card.topAnchor.constraint(equalTo: effect.topAnchor),
            card.bottomAnchor.constraint(equalTo: effect.bottomAnchor),

            icon.topAnchor.constraint(equalTo: card.topAnchor, constant: 26),
            icon.centerXAnchor.constraint(equalTo: card.centerXAnchor),
            icon.widthAnchor.constraint(equalToConstant: 42),
            icon.heightAnchor.constraint(equalToConstant: 42),

            titleLabel.topAnchor.constraint(equalTo: icon.bottomAnchor, constant: 14),
            titleLabel.leadingAnchor.constraint(equalTo: card.leadingAnchor, constant: 28),
            titleLabel.trailingAnchor.constraint(equalTo: card.trailingAnchor, constant: -28),

            messageLabel.topAnchor.constraint(equalTo: titleLabel.bottomAnchor, constant: 8),
            messageLabel.leadingAnchor.constraint(equalTo: card.leadingAnchor, constant: 28),
            messageLabel.trailingAnchor.constraint(equalTo: card.trailingAnchor, constant: -28),

            countdownValueLabel.topAnchor.constraint(equalTo: messageLabel.bottomAnchor, constant: 16),
            countdownValueLabel.leadingAnchor.constraint(equalTo: card.leadingAnchor, constant: 28),
            countdownValueLabel.trailingAnchor.constraint(equalTo: card.trailingAnchor, constant: -28),

            countdownHintLabel.topAnchor.constraint(equalTo: countdownValueLabel.bottomAnchor, constant: 2),
            countdownHintLabel.leadingAnchor.constraint(equalTo: card.leadingAnchor, constant: 28),
            countdownHintLabel.trailingAnchor.constraint(equalTo: card.trailingAnchor, constant: -28),

            progress.topAnchor.constraint(equalTo: countdownHintLabel.bottomAnchor, constant: 12),
            progress.leadingAnchor.constraint(equalTo: card.leadingAnchor, constant: 36),
            progress.trailingAnchor.constraint(equalTo: card.trailingAnchor, constant: -36),
            progress.heightAnchor.constraint(equalToConstant: 6),

            buttonRow.leadingAnchor.constraint(equalTo: card.leadingAnchor, constant: 24),
            buttonRow.trailingAnchor.constraint(equalTo: card.trailingAnchor, constant: -24),
            buttonRow.bottomAnchor.constraint(equalTo: card.bottomAnchor, constant: -22),
            buttonRow.heightAnchor.constraint(equalToConstant: 34),
            buttonRow.topAnchor.constraint(greaterThanOrEqualTo: progress.bottomAnchor, constant: 18),
        ])

        panel.contentView = root
        if let content = panel.contentView {
            content.wantsLayer = true
            content.layer?.cornerRadius = 18
            content.layer?.masksToBounds = true
        }
    }

    private func makeIconView() -> NSView {
        let wrap = NSView(frame: .zero)
        wrap.wantsLayer = true
        wrap.layer?.cornerRadius = 12
        wrap.layer?.backgroundColor = NSColor.systemOrange.withAlphaComponent(0.18).cgColor

        let symbol = NSImage(systemSymbolName: "clock.badge.exclamationmark", accessibilityDescription: "Activity Check")
            ?? NSImage(systemSymbolName: "exclamationmark.triangle.fill", accessibilityDescription: "Activity Check")
        let config = NSImage.SymbolConfiguration(pointSize: 20, weight: .semibold)
        let imageView = NSImageView(image: symbol?.withSymbolConfiguration(config) ?? NSImage())
        imageView.contentTintColor = .systemOrange
        imageView.translatesAutoresizingMaskIntoConstraints = false
        wrap.addSubview(imageView)

        NSLayoutConstraint.activate([
            imageView.centerXAnchor.constraint(equalTo: wrap.centerXAnchor),
            imageView.centerYAnchor.constraint(equalTo: wrap.centerYAnchor),
        ])
        return wrap
    }

    private func makeButton(title: String, isPrimary: Bool) -> NSButton {
        let button = NSButton(title: title, target: nil, action: nil)
        button.bezelStyle = .rounded
        button.setButtonType(.momentaryPushIn)
        button.controlSize = .large
        button.font = NSFont.systemFont(ofSize: 13, weight: .semibold)
        button.isBordered = true
        if isPrimary {
            button.keyEquivalent = "\r"
            if #available(macOS 11.0, *) {
                button.hasDestructiveAction = false
            }
            button.bezelColor = NSColor.controlAccentColor
        }
        button.wantsLayer = true
        return button
    }

    private func refreshCountdown(animated: Bool) {
        guard showCountdown else { return }
        countdownValueLabel.stringValue = "\(remaining)"
        countdownHintLabel.stringValue = remaining == 1
            ? "Closes automatically in 1 second"
            : "Closes automatically in \(remaining) seconds"
        if animated {
            NSAnimationContext.runAnimationGroup { context in
                context.duration = 0.25
                progress.animator().doubleValue = Double(remaining)
            }
        } else {
            progress.doubleValue = Double(remaining)
        }
    }

    private func startTimer() {
        guard showCountdown, remaining > 0 else { return }
        let timer = Timer(timeInterval: 1.0, repeats: true) { [weak self] active in
            guard let self = self, !self.closed else {
                active.invalidate()
                return
            }
            self.remaining = max(0, self.remaining - 1)
            self.refreshCountdown(animated: true)
            if self.remaining == 0 {
                self.finish(timedOut: true, button: nil)
            }
        }
        self.timer = timer
        RunLoop.current.add(timer, forMode: .common)
    }

    private func stopTimer() {
        timer?.invalidate()
        timer = nil
    }

    @objc private func buttonClicked(_ sender: NSButton) {
        finish(timedOut: false, button: sender.title)
    }

    private func finish(timedOut: Bool, button: String?) {
        guard !closed else { return }
        closed = true
        self.timedOut = timedOut
        selectedButton = button
        stopTimer()
        NSApp.stopModal(withCode: timedOut ? .abort : .OK)
        panel.orderOut(nil)
    }

    func windowShouldClose(_ sender: NSWindow) -> Bool {
        finish(timedOut: false, button: nil)
        return false
    }

    func run() -> (timedOut: Bool, button: String?) {
        NSApp.activate(ignoringOtherApps: true)
        panel.makeKeyAndOrderFront(nil)
        startTimer()
        let session = NSApp.beginModalSession(for: panel)
        modalSession = session
        while true {
            let code = NSApp.runModalSession(session)
            if code != .continue {
                break
            }
            RunLoop.current.run(mode: .default, before: Date(timeIntervalSinceNow: 0.05))
            if closed {
                break
            }
        }
        if modalSession != nil {
            NSApp.endModalSession(session)
            modalSession = nil
        }
        stopTimer()
        return (timedOut, selectedButton)
    }
}

let app = NSApplication.shared
app.setActivationPolicy(.accessory)
app.finishLaunching()
app.activate(ignoringOtherApps: true)

let dialog = PremiumActivityDialog(
    title: title,
    message: message,
    buttons: buttons,
    defaultButton: defaultButton,
    timeout: timeout,
    showCountdown: showCountdown
)
let result = dialog.run()

if result.timedOut {
    print("gave up:true")
    exit(0)
}
if let button = result.button {
    print("button returned:" + button)
} else {
    print("dismissed:true")
}
