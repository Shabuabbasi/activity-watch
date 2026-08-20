// Sign In / Register window for the Sterlings Works desktop agent.
//
// Styling mirrors the web dashboard: the palette below is the @theme block in
// activitywatch-dashboard/client/src/index.css, and the layout follows
// client/src/pages/Login.tsx (logo + wordmark above a bordered card).
//
// Reads a base64 JSON payload as argv[1], talks to /api/agent/login and
// /api/agent/register itself so failures can be shown inline, and prints the
// successful server response as one line of JSON on stdout. The Python agent
// persists whatever is printed.
//
// Build (the DMG ships the compiled binary so employee Macs need no toolchain):
//   swiftc -O -o bin/macos-login-window macos_login_window.swift \
//     -framework AppKit -framework Foundation

import AppKit
import Foundation

// MARK: - Payload

let payload: [String: Any] = {
    guard CommandLine.arguments.count > 1,
          let data = Data(base64Encoded: CommandLine.arguments[1]),
          let parsed = try? JSONSerialization.jsonObject(with: data) as? [String: Any]
    else { return [:] }
    return parsed
}()

func payloadString(_ key: String, _ fallback: String = "") -> String {
    (payload[key] as? String) ?? fallback
}

func payloadBool(_ key: String, _ fallback: Bool = false) -> Bool {
    (payload[key] as? Bool) ?? fallback
}

let apiBase: String = {
    let raw = payloadString("apiBase")
    return raw.hasSuffix("/") ? String(raw.dropLast()) : raw
}()
let windowTitle = payloadString("title", "Sterlings Works")
// Initial values only. The window paints immediately with these (both default
// to false, i.e. no Register footer) rather than waiting on a network round
// trip; LoginController.loadSignupPolicy() fetches the real values right after
// the window is shown and re-renders once they resolve.
let initialAllowRegister = payloadBool("allowRegister", false)
let initialRequireCompanyCode = payloadBool("requireCompanyCode", false)
let requestTimeout = (payload["timeout"] as? Double) ?? 20
let agentUserAgent = "sterlings-idle-agent/macos-login-window"

func makeAPIURL(path: String) -> URL? {
    guard var components = URLComponents(string: apiBase),
          let host = components.host?.trimmingCharacters(in: .whitespacesAndNewlines),
          !host.isEmpty,
          host.lowercased() != "http",
          host.lowercased() != "https"
    else { return nil }
    let trimmedPath = path.hasPrefix("/") ? path : "/" + path
    if components.path.isEmpty || components.path == "/" {
        components.path = trimmedPath
    } else {
        let basePath = components.path.hasSuffix("/")
            ? String(components.path.dropLast())
            : components.path
        components.path = basePath + trimmedPath
    }
    return components.url
}

// MARK: - Style

func hexColor(_ value: UInt32) -> NSColor {
    NSColor(
        srgbRed: CGFloat((value >> 16) & 0xFF) / 255,
        green: CGFloat((value >> 8) & 0xFF) / 255,
        blue: CGFloat(value & 0xFF) / 255,
        alpha: 1
    )
}

// --color-* tokens from the dashboard's index.css.
let colorBg = hexColor(0xF4_F7FF)
let colorPanel = hexColor(0xFF_FFFF)
let colorPanel2 = hexColor(0xEE_F4FF)
let colorBorder = hexColor(0xE2_E8F0)
let colorInk = hexColor(0x11_1827)
let colorMuted = hexColor(0x4B_5563)
let colorBrand = hexColor(0x00_66FF)
let colorBrand2 = hexColor(0x00_CCFF)
let colorDanger = hexColor(0xB4_2318)
let colorSuccess = hexColor(0x02_7A48)

let contentWidth: CGFloat = 420
let outerPadding: CGFloat = 28
// Content runs under the transparent titlebar, so keep clear of the traffic lights.
let titlebarInset: CGFloat = 34

let logoImage: NSImage? = {
    let path = payloadString("logoPath")
    guard !path.isEmpty else { return nil }
    return NSImage(contentsOfFile: path)
}()

/// "Works" in the dashboard's brand gradient, rendered by masking a gradient with
/// the glyphs so it matches `.gradient-text` in index.css.
func gradientTextImage(_ text: String, font: NSFont) -> NSImage {
    let attributed = NSAttributedString(
        string: text, attributes: [.font: font, .foregroundColor: NSColor.black]
    )
    let size = NSSize(width: ceil(attributed.size().width), height: ceil(attributed.size().height))
    let image = NSImage(size: size)
    image.lockFocus()
    attributed.draw(at: .zero)
    NSGraphicsContext.current?.compositingOperation = .sourceIn
    NSGradient(starting: colorBrand, ending: colorBrand2)?
        .draw(in: NSRect(origin: .zero, size: size), angle: 0)
    image.unlockFocus()
    return image
}

// MARK: - Views

/// Fallback mark when the bundled logo is missing.
final class LogoFallbackView: NSView {
    override var intrinsicContentSize: NSSize { NSSize(width: 44, height: 44) }

    override func draw(_ dirtyRect: NSRect) {
        let rounded = NSBezierPath(roundedRect: bounds, xRadius: 12, yRadius: 12)
        colorBrand.setFill()
        rounded.fill()

        let check = NSBezierPath()
        check.move(to: NSPoint(x: bounds.width * 0.26, y: bounds.height * 0.52))
        check.line(to: NSPoint(x: bounds.width * 0.44, y: bounds.height * 0.33))
        check.line(to: NSPoint(x: bounds.width * 0.76, y: bounds.height * 0.68))
        check.lineWidth = 4
        check.lineCapStyle = .round
        check.lineJoinStyle = .round
        NSColor.white.setStroke()
        check.stroke()
    }
}

/// Caption above a filled, bordered text field. Mirrors `.input` in index.css.
final class FieldRow: NSView, NSTextFieldDelegate {
    let field: NSTextField
    private let box = NSView()

    init(caption: String, secure: Bool = false, placeholder: String) {
        field = secure ? NSSecureTextField() : NSTextField()
        super.init(frame: .zero)

        let label = NSTextField(labelWithString: caption)
        label.font = .systemFont(ofSize: 12)
        label.textColor = colorMuted

        field.isBordered = false
        field.drawsBackground = false
        field.focusRingType = .none
        field.font = .systemFont(ofSize: 13)
        field.textColor = colorInk
        field.delegate = self
        field.placeholderAttributedString = NSAttributedString(
            string: placeholder,
            attributes: [.foregroundColor: colorMuted, .font: NSFont.systemFont(ofSize: 13)]
        )

        box.wantsLayer = true
        box.layer?.backgroundColor = colorPanel2.cgColor
        box.layer?.borderWidth = 1
        box.layer?.borderColor = colorBorder.cgColor
        box.layer?.cornerRadius = 8
        box.addSubview(field)

        addSubview(label)
        addSubview(box)
        for view in [label, box, field] { view.translatesAutoresizingMaskIntoConstraints = false }

        NSLayoutConstraint.activate([
            label.topAnchor.constraint(equalTo: topAnchor),
            label.leadingAnchor.constraint(equalTo: leadingAnchor),

            box.topAnchor.constraint(equalTo: label.bottomAnchor, constant: 6),
            box.leadingAnchor.constraint(equalTo: leadingAnchor),
            box.trailingAnchor.constraint(equalTo: trailingAnchor),
            box.bottomAnchor.constraint(equalTo: bottomAnchor),
            box.heightAnchor.constraint(equalToConstant: 36),

            field.leadingAnchor.constraint(equalTo: box.leadingAnchor, constant: 11),
            field.trailingAnchor.constraint(equalTo: box.trailingAnchor, constant: -11),
            field.centerYAnchor.constraint(equalTo: box.centerYAnchor),
        ])
    }

    required init?(coder: NSCoder) { fatalError("not used") }

    var value: String { field.stringValue.trimmingCharacters(in: .whitespacesAndNewlines) }
    var rawValue: String { field.stringValue }

    // `.input` focuses to the brand colour on the web.
    func controlTextDidBeginEditing(_ obj: Notification) {
        box.layer?.borderColor = colorBrand.cgColor
    }

    func controlTextDidEndEditing(_ obj: Notification) {
        box.layer?.borderColor = colorBorder.cgColor
    }
}

/// Brand gradient button, matching `.btn-primary`.
final class GradientButton: NSButton {
    private let gradient = CAGradientLayer()
    private var text = ""

    init(title: String) {
        super.init(frame: .zero)
        isBordered = false
        wantsLayer = true
        layer?.cornerRadius = 8
        layer?.masksToBounds = true

        gradient.colors = [colorBrand.cgColor, colorBrand2.cgColor]
        gradient.startPoint = CGPoint(x: 0, y: 1)
        gradient.endPoint = CGPoint(x: 1, y: 0)
        layer?.addSublayer(gradient)

        setTitle(title)
    }

    required init?(coder: NSCoder) { fatalError("not used") }

    override func layout() {
        super.layout()
        gradient.frame = bounds
    }

    func setTitle(_ value: String) {
        text = value
        refreshTitle()
    }

    /// `.btn-primary:disabled` drops to 50% opacity.
    var busy: Bool = false {
        didSet {
            isEnabled = !busy
            alphaValue = busy ? 0.5 : 1
            refreshTitle()
        }
    }

    private func refreshTitle() {
        attributedTitle = NSAttributedString(
            string: busy ? "Please wait..." : text,
            attributes: [
                .foregroundColor: NSColor.white,
                .font: NSFont.systemFont(ofSize: 14, weight: .semibold),
            ]
        )
    }

    override func resetCursorRects() {
        addCursorRect(bounds, cursor: .pointingHand)
    }
}

func linkButton(_ text: String, color: NSColor, bold: Bool, target: AnyObject, action: Selector) -> NSButton {
    let button = NSButton(title: "", target: target, action: action)
    button.isBordered = false
    button.attributedTitle = NSAttributedString(
        string: text,
        attributes: [
            .foregroundColor: color,
            .font: NSFont.systemFont(ofSize: 11, weight: bold ? .semibold : .regular),
        ]
    )
    return button
}

enum ToastKind {
    case error
    case success
    case info

    var accent: NSColor {
        switch self {
        case .error: return colorDanger
        case .success: return colorSuccess
        case .info: return colorBrand
        }
    }

    var background: NSColor {
        switch self {
        case .error: return hexColor(0xFE_F3F2)
        case .success: return hexColor(0xEC_FDF3)
        case .info: return hexColor(0xEE_F4FF)
        }
    }

    var border: NSColor {
        switch self {
        case .error: return hexColor(0xFE_CDCA)
        case .success: return hexColor(0xAB_EFC6)
        case .info: return hexColor(0xBF_DBFE)
        }
    }

    var title: String {
        switch self {
        case .error: return "Something went wrong"
        case .success: return "Success"
        case .info: return "Notice"
        }
    }
}

/// Floating toast that slides in under the titlebar for login/register feedback.
final class ToastView: NSView {
    private let titleLabel = NSTextField(labelWithString: "")
    private let messageLabel = NSTextField(labelWithString: "")
    private let iconLabel = NSTextField(labelWithString: "")
    private var hideWorkItem: DispatchWorkItem?

    override init(frame frameRect: NSRect) {
        super.init(frame: frameRect)
        wantsLayer = true
        layer?.cornerRadius = 10
        layer?.borderWidth = 1
        layer?.masksToBounds = true
        isHidden = true
        alphaValue = 0

        iconLabel.font = .systemFont(ofSize: 14, weight: .bold)
        iconLabel.alignment = .center

        titleLabel.font = .systemFont(ofSize: 12, weight: .semibold)
        titleLabel.textColor = colorInk

        messageLabel.font = .systemFont(ofSize: 12)
        messageLabel.textColor = colorMuted
        messageLabel.maximumNumberOfLines = 4
        messageLabel.lineBreakMode = .byWordWrapping
        messageLabel.cell?.wraps = true

        let textStack = NSStackView(views: [titleLabel, messageLabel])
        textStack.orientation = .vertical
        textStack.alignment = .leading
        textStack.spacing = 2

        let row = NSStackView(views: [iconLabel, textStack])
        row.orientation = .horizontal
        row.alignment = .top
        row.spacing = 10
        row.translatesAutoresizingMaskIntoConstraints = false
        addSubview(row)

        iconLabel.translatesAutoresizingMaskIntoConstraints = false
        NSLayoutConstraint.activate([
            row.topAnchor.constraint(equalTo: topAnchor, constant: 12),
            row.leadingAnchor.constraint(equalTo: leadingAnchor, constant: 12),
            row.trailingAnchor.constraint(equalTo: trailingAnchor, constant: -12),
            row.bottomAnchor.constraint(equalTo: bottomAnchor, constant: -12),
            iconLabel.widthAnchor.constraint(equalToConstant: 18),
        ])

        let click = NSClickGestureRecognizer(target: self, action: #selector(dismissNow))
        addGestureRecognizer(click)
    }

    required init?(coder: NSCoder) { fatalError("not used") }

    func present(_ message: String, kind: ToastKind, autoHideAfter seconds: TimeInterval = 4.5) {
        hideWorkItem?.cancel()
        titleLabel.stringValue = kind.title
        messageLabel.stringValue = message
        messageLabel.preferredMaxLayoutWidth = contentWidth - (outerPadding * 2) - 54
        iconLabel.stringValue = kind == .success ? "✓" : (kind == .info ? "ℹ" : "!")
        iconLabel.textColor = kind.accent
        titleLabel.textColor = kind.accent
        layer?.backgroundColor = kind.background.cgColor
        layer?.borderColor = kind.border.cgColor

        isHidden = false
        alphaValue = 0
        animator().alphaValue = 1

        let work = DispatchWorkItem { [weak self] in
            self?.dismissNow()
        }
        hideWorkItem = work
        DispatchQueue.main.asyncAfter(deadline: .now() + seconds, execute: work)
    }

    @objc func dismissNow() {
        hideWorkItem?.cancel()
        hideWorkItem = nil
        NSAnimationContext.runAnimationGroup({ context in
            context.duration = 0.2
            animator().alphaValue = 0
        }, completionHandler: { [weak self] in
            self?.isHidden = true
        })
    }
}

// MARK: - Controller

final class LoginController: NSObject, NSWindowDelegate, NSApplicationDelegate {
    private let window: NSWindow
    private let card = NSView()
    private let cardStack = NSStackView()
    private let outerStack = NSStackView()
    private let formWidth: CGFloat = contentWidth - (outerPadding * 2)

    private let heading = NSTextField(labelWithString: "Sign in")
    private let nameRow = FieldRow(caption: "Full name", placeholder: "Your name")
    private let emailRow = FieldRow(caption: "Email", placeholder: "you@company.com")
    private let passwordRow = FieldRow(caption: "Password", secure: true, placeholder: "Password")
    private let codeRow = FieldRow(caption: "Company code", placeholder: "Company code")
    private let rememberBox = NSButton(checkboxWithTitle: "Remember Me", target: nil, action: nil)
    private var forgotButton = NSButton()
    private let submitButton: GradientButton
    private let footerText = NSTextField(labelWithString: "")
    private var footerAction = NSButton()
    private let optionsRow = NSStackView()
    private let footerRow = NSStackView()
    private let toast = ToastView()

    private var registering = false
    private var emitted = false

    // Signup policy starts as whatever the caller already knew (usually
    // nothing, for the common native-window path) and is resolved
    // asynchronously by loadSignupPolicy() after the window is already on
    // screen, so first paint never depends on this network call.
    private var allowRegister: Bool
    private var requireCompanyCode: Bool
    private var policyResolved = false

    override init() {
        // Same chrome employees get on Windows: close / minimize / zoom, with
        // the form staying centered when the window is resized or maximized.
        window = NSWindow(
            contentRect: NSRect(x: 0, y: 0, width: 720, height: 560),
            styleMask: [.titled, .closable, .miniaturizable, .resizable, .fullSizeContentView],
            backing: .buffered,
            defer: false
        )
        submitButton = GradientButton(title: "Sign in")
        allowRegister = initialAllowRegister
        requireCompanyCode = initialRequireCompanyCode
        super.init()

        submitButton.target = self
        submitButton.action = #selector(submit)

        // Chrome that reads as a normal macOS app window: real traffic lights, no
        // heavy title bar, draggable anywhere.
        window.title = windowTitle
        window.titlebarAppearsTransparent = true
        window.titleVisibility = .hidden
        window.isMovableByWindowBackground = true
        window.backgroundColor = colorBg
        window.isReleasedWhenClosed = false
        window.collectionBehavior.insert(.fullScreenPrimary)
        window.minSize = NSSize(width: contentWidth, height: 420)
        window.delegate = self
        window.center()

        build()
        render()
        applyInitialToast()
    }

    // MARK: Layout

    private func build() {
        let root = NSView()
        root.wantsLayer = true
        root.layer?.backgroundColor = colorBg.cgColor
        window.contentView = root

        let header = buildHeader()
        buildCard()

        outerStack.orientation = .vertical
        outerStack.alignment = .leading
        outerStack.spacing = 20
        outerStack.translatesAutoresizingMaskIntoConstraints = false
        outerStack.addArrangedSubview(header)
        outerStack.addArrangedSubview(card)
        root.addSubview(outerStack)

        toast.translatesAutoresizingMaskIntoConstraints = false
        root.addSubview(toast)

        NSLayoutConstraint.activate([
            outerStack.centerXAnchor.constraint(equalTo: root.centerXAnchor),
            outerStack.centerYAnchor.constraint(equalTo: root.centerYAnchor, constant: titlebarInset / 2),
            outerStack.widthAnchor.constraint(equalToConstant: formWidth),
            outerStack.leadingAnchor.constraint(
                greaterThanOrEqualTo: root.leadingAnchor, constant: outerPadding
            ),
            outerStack.trailingAnchor.constraint(
                lessThanOrEqualTo: root.trailingAnchor, constant: -outerPadding
            ),
            outerStack.topAnchor.constraint(
                greaterThanOrEqualTo: root.topAnchor, constant: titlebarInset
            ),
            outerStack.bottomAnchor.constraint(
                lessThanOrEqualTo: root.bottomAnchor, constant: -outerPadding
            ),
            card.widthAnchor.constraint(equalTo: outerStack.widthAnchor),
            header.widthAnchor.constraint(equalTo: outerStack.widthAnchor),

            toast.topAnchor.constraint(equalTo: root.topAnchor, constant: titlebarInset),
            toast.centerXAnchor.constraint(equalTo: outerStack.centerXAnchor),
            toast.widthAnchor.constraint(equalTo: outerStack.widthAnchor),
        ])
    }

    private func buildHeader() -> NSView {
        let mark: NSView
        if let logoImage = logoImage {
            let imageView = NSImageView(image: logoImage)
            imageView.imageScaling = .scaleProportionallyUpOrDown
            mark = imageView
        } else {
            mark = LogoFallbackView()
        }
        mark.translatesAutoresizingMaskIntoConstraints = false
        mark.widthAnchor.constraint(equalToConstant: 44).isActive = true
        mark.heightAnchor.constraint(equalToConstant: 44).isActive = true

        let wordmarkFont = NSFont.systemFont(ofSize: 20, weight: .bold)
        let sterlings = NSTextField(labelWithString: "Sterlings ")
        sterlings.font = wordmarkFont
        sterlings.textColor = colorInk
        let works = NSImageView(image: gradientTextImage("Works", font: wordmarkFont))
        works.translatesAutoresizingMaskIntoConstraints = false
        works.widthAnchor.constraint(equalToConstant: works.image?.size.width ?? 0).isActive = true
        works.heightAnchor.constraint(equalToConstant: works.image?.size.height ?? 0).isActive = true

        let wordmark = NSStackView(views: [sterlings, works])
        wordmark.orientation = .horizontal
        wordmark.spacing = 0
        wordmark.alignment = .centerY

        let subtitle = NSTextField(labelWithString: "Enterprise activity monitoring")
        subtitle.font = .systemFont(ofSize: 12)
        subtitle.textColor = colorMuted

        let titles = NSStackView(views: [wordmark, subtitle])
        titles.orientation = .vertical
        titles.alignment = .leading
        titles.spacing = 2

        let header = NSStackView(views: [mark, titles])
        header.orientation = .horizontal
        header.alignment = .centerY
        header.spacing = 12
        return header
    }

    private func buildCard() {
        // `.card`: white panel, 1px border, 16px radius, soft shadow.
        card.wantsLayer = true
        card.layer?.backgroundColor = colorPanel.cgColor
        card.layer?.cornerRadius = 16
        card.layer?.borderWidth = 1
        card.layer?.borderColor = colorBorder.cgColor
        card.layer?.shadowColor = colorBrand.withAlphaComponent(0.10).cgColor
        card.layer?.shadowOpacity = 1
        card.layer?.shadowRadius = 12
        card.layer?.shadowOffset = CGSize(width: 0, height: -2)
        card.layer?.masksToBounds = false

        heading.font = .systemFont(ofSize: 16, weight: .semibold)
        heading.textColor = colorInk

        rememberBox.state = .on
        rememberBox.attributedTitle = NSAttributedString(
            string: "Remember Me",
            attributes: [.foregroundColor: colorMuted, .font: NSFont.systemFont(ofSize: 11)]
        )
        forgotButton = linkButton(
            "Forgot Password?", color: colorBrand, bold: false, target: self,
            action: #selector(forgotPassword)
        )
        optionsRow.orientation = .horizontal
        optionsRow.addView(rememberBox, in: .leading)
        optionsRow.addView(forgotButton, in: .trailing)

        footerText.font = .systemFont(ofSize: 11)
        footerText.textColor = colorMuted
        footerAction = linkButton(
            "REGISTER", color: colorBrand, bold: true, target: self, action: #selector(toggleMode)
        )
        footerRow.orientation = .vertical
        footerRow.alignment = .centerX
        footerRow.spacing = 2
        footerRow.addView(footerText, in: .center)
        footerRow.addView(footerAction, in: .center)

        cardStack.orientation = .vertical
        cardStack.alignment = .leading
        cardStack.spacing = 14
        cardStack.translatesAutoresizingMaskIntoConstraints = false
        card.addSubview(cardStack)

        NSLayoutConstraint.activate([
            cardStack.topAnchor.constraint(equalTo: card.topAnchor, constant: 20),
            cardStack.leadingAnchor.constraint(equalTo: card.leadingAnchor, constant: 20),
            cardStack.trailingAnchor.constraint(equalTo: card.trailingAnchor, constant: -20),
            cardStack.bottomAnchor.constraint(equalTo: card.bottomAnchor, constant: -20),
        ])

        for view in [heading, nameRow, emailRow, passwordRow, codeRow, optionsRow, submitButton, footerRow] {
            cardStack.addView(view, in: .top)
            view.translatesAutoresizingMaskIntoConstraints = false
            view.widthAnchor.constraint(equalTo: cardStack.widthAnchor).isActive = true
        }
        submitButton.heightAnchor.constraint(equalToConstant: 42).isActive = true

        for row in [nameRow, emailRow, passwordRow, codeRow] {
            row.field.target = self
            row.field.action = #selector(submit)
        }
    }

    private func render() {
        nameRow.isHidden = !registering
        codeRow.isHidden = !(registering && requireCompanyCode)
        // Resetting a password only makes sense for an account that already exists.
        forgotButton.isHidden = registering

        heading.stringValue = registering ? "Create your account" : "Sign in"
        submitButton.setTitle(registering ? "Create account" : "Sign in")

        if !policyResolved && !registering {
            // Signup policy hasn't come back yet: say so instead of just
            // omitting the row, so the window doesn't look unfinished while
            // the async fetch is still in flight.
            footerRow.isHidden = false
            footerText.stringValue = "Checking sign-up options…"
            footerAction.isHidden = true
        } else {
            footerRow.isHidden = !allowRegister
            footerAction.isHidden = false
            footerText.stringValue = registering ? "Already have an account?" : "Don't have an account?"
            footerAction.attributedTitle = NSAttributedString(
                string: registering ? "SIGN IN" : "REGISTER",
                attributes: [
                    .foregroundColor: colorBrand,
                    .font: NSFont.systemFont(ofSize: 11, weight: .semibold),
                ]
            )
        }

        window.layoutIfNeeded()
        // Keep the form height as a floor so Sign in ↔ Register never clips, but
        // do not shrink a maximized / user-resized window back to the dialog size.
        let formHeight =
            cardStack.fittingSize.height + 40 + 44 + titlebarInset + (outerPadding * 2) + 20
        let minHeight = max(420, formHeight)
        window.minSize = NSSize(width: contentWidth, height: minHeight)
        if !window.styleMask.contains(.fullScreen),
           window.isZoomed == false {
            let current = window.contentRect(forFrameRect: window.frame).size
            if current.width < contentWidth || current.height < minHeight {
                window.setContentSize(
                    NSSize(
                        width: max(current.width, 720),
                        height: max(current.height, minHeight)
                    )
                )
            }
        }
        window.makeFirstResponder((registering ? nameRow : emailRow).field)
    }

    private func applyInitialToast() {
        emailRow.field.stringValue = payloadString("email")
        if !payloadString("error").isEmpty {
            showToast(payloadString("error"), kind: .error)
        } else if !payloadString("notice").isEmpty {
            showToast(payloadString("notice"), kind: .success)
        }
    }

    func present() {
        window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
        loadSignupPolicy()
    }

    /// Fetches /api/agent/config in the background, after the window is
    /// already visible, so the Register footer resolves without ever
    /// blocking first paint. Fails soft: if the request errors out or times
    /// out, the footer just stays hidden, same as a "no signup" answer.
    private func loadSignupPolicy() {
        guard let url = makeAPIURL(path: "/api/agent/config") else {
            fputs("login-window: missing or invalid apiBase=\(apiBase)\n", stderr)
            policyResolved = true
            render()
            return
        }
        var request = URLRequest(url: url)
        request.httpMethod = "GET"
        request.timeoutInterval = requestTimeout
        request.setValue(agentUserAgent, forHTTPHeaderField: "User-Agent")
        request.setValue("application/json", forHTTPHeaderField: "Accept")

        URLSession.shared.dataTask(with: request) { [weak self] data, response, error in
            var resolvedAllowRegister = false
            var resolvedRequireCompanyCode = false
            let status = (response as? HTTPURLResponse)?.statusCode ?? 0
            if error == nil, (200..<300).contains(status), let data = data,
               let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any] {
                resolvedAllowRegister = (json["signupEnabled"] as? Bool) ?? false
                resolvedRequireCompanyCode = (json["requireCompanyCode"] as? Bool) ?? false
            }
            DispatchQueue.main.async {
                guard let self = self else { return }
                self.allowRegister = resolvedAllowRegister
                self.requireCompanyCode = resolvedRequireCompanyCode
                self.policyResolved = true
                self.render()
            }
        }.resume()
    }

    private func showToast(_ message: String, kind: ToastKind) {
        guard !message.isEmpty else {
            toast.dismissNow()
            return
        }
        toast.present(message, kind: kind)
        // Keep the toast above the card while still allowing clicks on fields.
        if let root = window.contentView {
            root.addSubview(toast, positioned: .above, relativeTo: nil)
        }
    }

    private func friendlyStatusMessage(status: Int, serverDetail: String?, errorCode: String? = nil) -> String {
        if let serverDetail = serverDetail?.trimmingCharacters(in: .whitespacesAndNewlines),
           !serverDetail.isEmpty {
            return serverDetail
        }
        if let errorCode = errorCode {
            switch errorCode {
            case "USER_ALREADY_LOGGED_IN":
                return "You are already logged in on another device. Please log out from that device first."
            case "DEVICE_SESSION_ACTIVE":
                return "Another employee is signed in on this device. Please sign out from that device first."
            default:
                break
            }
        }
        switch status {
        case 0:
            return "Cannot reach the Sterlings server. Check your internet connection and try again."
        case 400:
            return "Please check your details and try again."
        case 401:
            return "Incorrect email or password."
        case 403:
            return "This account is not allowed to sign in yet. Ask your administrator for access."
        case 404:
            return "No account was found for that email."
        case 409:
            return "This request could not be completed because of a conflict. Please try again."
        case 429:
            return "Too many attempts. Please wait a moment and try again."
        case 500...599:
            return "The Sterlings server had a problem. Please try again in a moment."
        default:
            return "Sign in failed (HTTP \(status)). Please try again."
        }
    }

    // MARK: Actions

    @objc private func toggleMode() {
        registering.toggle()
        toast.dismissNow()
        render()
    }

    @objc private func forgotPassword() {
        let alert = NSAlert()
        alert.messageText = "Forgot password"
        alert.informativeText = "Forgot password will be available soon."
        alert.alertStyle = .informational
        alert.beginSheetModal(for: window, completionHandler: nil)
    }

    @objc private func submit() {
        guard !submitButton.busy else { return }

        let email = emailRow.value
        let password = passwordRow.rawValue
        guard !email.isEmpty, !password.isEmpty else {
            return showToast("Email and password are required.", kind: .error)
        }

        var body: [String: Any] = [
            "email": email,
            "password": password,
            "deviceId": payloadString("deviceId"),
            "hostname": payloadString("hostname"),
            "os": payloadString("os"),
            "appVersion": payloadString("appVersion"),
        ]
        var path = "/api/agent/login"

        if registering {
            guard !nameRow.value.isEmpty else {
                return showToast("Please enter your full name.", kind: .error)
            }
            guard password.count >= 8 else {
                return showToast("Password must be at least 8 characters.", kind: .error)
            }
            if requireCompanyCode && codeRow.value.isEmpty {
                return showToast("A company code is required to register.", kind: .error)
            }
            path = "/api/agent/register"
            body["name"] = nameRow.value
            if !codeRow.value.isEmpty { body["companyCode"] = codeRow.value }
        }

        toast.dismissNow()
        submitButton.busy = true
        post(path: path, body: body) { [weak self] status, json, transportError in
            guard let self = self else { return }
            self.submitButton.busy = false
            self.handle(status: status, json: json, transportError: transportError)
        }
    }

    private func handle(status: Int, json: [String: Any]?, transportError: String?) {
        if let transportError = transportError {
            return showToast(
                "Cannot reach the Sterlings server. Check your connection and try again. (\(transportError))",
                kind: .error
            )
        }

        // Registration that needs an admin to enable the account.
        if status == 202, let message = json?["message"] as? String {
            registering = false
            render()
            return showToast(message, kind: .success)
        }

        guard (200..<300).contains(status), let json = json else {
            let details = json?["details"] as? [String: Any]
            let errorCode = details?["code"] as? String
            let detail = friendlyStatusMessage(
                status: status,
                serverDetail: json?["error"] as? String,
                errorCode: errorCode
            )
            return showToast(detail, kind: .error)
        }

        var result = json
        result["action"] = registering ? "register" : "login"
        result["remember"] = rememberBox.state == .on
        emit(result)
    }

    private func post(
        path: String,
        body: [String: Any],
        completion: @escaping (Int, [String: Any]?, String?) -> Void
    ) {
        guard let url = makeAPIURL(path: path) else {
            fputs("login-window: cannot build URL apiBase=\(apiBase) path=\(path)\n", stderr)
            return completion(0, nil, "invalid server URL")
        }
        fputs("login-window POST \(url.absoluteString)\n", stderr)
        var request = URLRequest(url: url)
        request.httpMethod = "POST"
        request.timeoutInterval = requestTimeout
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        request.setValue(agentUserAgent, forHTTPHeaderField: "User-Agent")
        request.httpBody = try? JSONSerialization.data(withJSONObject: body)

        URLSession.shared.dataTask(with: request) { data, response, error in
            let status = (response as? HTTPURLResponse)?.statusCode ?? 0
            let json = data.flatMap {
                try? JSONSerialization.jsonObject(with: $0) as? [String: Any]
            } ?? nil
            DispatchQueue.main.async {
                completion(status, json, error?.localizedDescription)
            }
        }.resume()
    }

    /// Print exactly one line of JSON, then leave.
    private func emit(_ result: [String: Any]) {
        guard !emitted else { return }
        emitted = true
        if let data = try? JSONSerialization.data(withJSONObject: result),
           let line = String(data: data, encoding: .utf8) {
            print(line)
        } else {
            print("{\"action\":\"cancel\"}")
        }
        fflush(stdout)
        exit(0)
    }

    private func emitCancel() {
        guard !emitted else { return }
        emitted = true
        print("{\"action\":\"cancel\"}")
        fflush(stdout)
    }

    func windowWillClose(_ notification: Notification) {
        emitCancel()
        exit(0)
    }

    // Cmd+Q must still tell the agent that nobody signed in.
    func applicationWillTerminate(_ notification: Notification) {
        emitCancel()
    }
}

// MARK: - Menu

/// Without a menu bar the text fields get no Cmd+C/V/A, which feels broken.
func buildMainMenu() -> NSMenu {
    let mainMenu = NSMenu()

    let appItem = NSMenuItem()
    let appMenu = NSMenu()
    appMenu.addItem(
        withTitle: "Hide \(windowTitle)", action: #selector(NSApplication.hide(_:)), keyEquivalent: "h"
    )
    appMenu.addItem(.separator())
    appMenu.addItem(
        withTitle: "Quit \(windowTitle)",
        action: #selector(NSApplication.terminate(_:)),
        keyEquivalent: "q"
    )
    appItem.submenu = appMenu
    mainMenu.addItem(appItem)

    let editItem = NSMenuItem()
    let editMenu = NSMenu(title: "Edit")
    editMenu.addItem(withTitle: "Undo", action: Selector(("undo:")), keyEquivalent: "z")
    editMenu.addItem(withTitle: "Redo", action: Selector(("redo:")), keyEquivalent: "Z")
    editMenu.addItem(.separator())
    editMenu.addItem(withTitle: "Cut", action: #selector(NSText.cut(_:)), keyEquivalent: "x")
    editMenu.addItem(withTitle: "Copy", action: #selector(NSText.copy(_:)), keyEquivalent: "c")
    editMenu.addItem(withTitle: "Paste", action: #selector(NSText.paste(_:)), keyEquivalent: "v")
    editMenu.addItem(
        withTitle: "Select All", action: #selector(NSText.selectAll(_:)), keyEquivalent: "a"
    )
    editItem.submenu = editMenu
    mainMenu.addItem(editItem)

    return mainMenu
}

// MARK: - Main

let app = NSApplication.shared
app.setActivationPolicy(.regular)
app.mainMenu = buildMainMenu()
if let logoImage = logoImage { app.applicationIconImage = logoImage }
let controller = LoginController()
app.delegate = controller
controller.present()
app.run()
