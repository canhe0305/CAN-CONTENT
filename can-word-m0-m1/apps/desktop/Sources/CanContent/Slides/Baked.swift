import AppKit
import CanContentKit
import CanContentCore

/// A view whose drawing is made into a picture when it changes, and shown by its layer.
///
/// AppKit shows a view's layer again whenever it likes: when the view or the card around it moves
/// or is resized, at the end of the frame, outside any budget, even when nothing in it changed. A
/// baked view then only hands over the picture it has. It is drawn again only when it says so
/// (`needsDisplay`), its size or the screen's scale changes; `bake()` draws it at once, so the
/// cost is counted where it is laid out.
///
/// A tall picture is drawn a strip at a time (`bakeSome()`), so that laying out the cards after the
/// W────S edge is let go never draws more in one frame than the frame has time for, however large the
/// notes are shown.
class Baked: NSView {
    private var picture: (image: CGImage?, size: CGSize, scale: CGFloat, version: Int)?
    private var version = 0
    /// A picture being drawn strip by strip, and how far down it is drawn.
    private var strips: (context: CGContext, size: CGSize, scale: CGFloat, version: Int, done: CGFloat)?
    /// The points drawn in one strip.
    static let strip: CGFloat = 320
    /// False where `render(scale:)` is replaced: drawn whole.
    class var drawsInStrips: Bool { true }

    override var wantsUpdateLayer: Bool { true }

    override var needsDisplay: Bool {
        get { super.needsDisplay }
        set {
            if newValue { version &+= 1 }
            super.needsDisplay = newValue
        }
    }

    override func setNeedsDisplay(_ invalidRect: NSRect) {
        version &+= 1
        super.setNeedsDisplay(invalidRect)
    }

    override func viewDidChangeEffectiveAppearance() {
        super.viewDidChangeEffectiveAppearance()
        needsDisplay = true
    }

    /// Drawn now if anything changed; shown either way.
    func bake() { while !bakeSome() {} }

    /// Draws the picture, or one strip of it if it is tall; true once it is drawn and shown.
    @discardableResult
    func bakeSome() -> Bool {
        guard let layer else { return true }
        let scale = window?.backingScaleFactor ?? 2
        if let p = picture, p.version == version, p.size == bounds.size, p.scale == scale {
            if layer.contents == nil, p.image != nil { show(p.image, scale) }
            strips = nil
            return true
        }
        guard Self.drawsInStrips, bounds.height > Self.strip * 1.5 else {
            strips = nil
            let image = render(scale: scale)
            picture = (image, bounds.size, scale, version)
            show(image, scale)
            return true
        }
        if strips == nil || strips?.size != bounds.size || strips?.scale != scale || strips?.version != version {
            guard let context = Self.context(bounds.size, scale: scale, space: window?.colorSpace?.cgColorSpace) else {
                picture = (nil, bounds.size, scale, version)
                show(nil, scale)
                return true
            }
            strips = (context, bounds.size, scale, version, 0)
        }
        guard var s = strips else { return true }
        let to = min(bounds.height, s.done + Self.strip)
        paint(s.context, CGRect(x: 0, y: s.done, width: bounds.width, height: to - s.done))
        s.done = to
        guard to >= bounds.height else { strips = s; return false }
        strips = nil
        let image = s.context.makeImage()
        picture = (image, bounds.size, scale, version)
        show(image, scale)
        return true
    }

    /// A colour under the picture, filled by the layer.
    var ground: NSColor? { nil }

    override func setFrameSize(_ size: NSSize) {
        let changed = size != frame.size
        super.setFrameSize(size)
        guard changed else { return }
        if let p = picture, p.size != size {
            // Never stretch the old bitmap (.resize distorts NotesView when redrawPolicy == .never).
            needsDisplay = true
            if layerContentsRedrawPolicy == .never, window != nil, size.width > 0, size.height > 0 {
                bake()
            }
        }
    }

    private func show(_ image: CGImage?, _ scale: CGFloat) {
        guard let layer else { return }
        var colour: CGColor?
        if let ground { effectiveAppearance.performAsCurrentDrawingAppearance { colour = ground.cgColor } }
        layer.masksToBounds = true
        layer.backgroundColor = colour
        layer.contentsScale = scale
        layer.contentsGravity = .topLeft
        layer.contents = image
    }

    override func updateLayer() { bake() }

    /// The picture: by default what `draw(_:)` draws, in the view's points, flipped as the view is.
    func render(scale: CGFloat) -> CGImage? {
        guard let context = Self.context(bounds.size, scale: scale, space: window?.colorSpace?.cgColorSpace) else { return nil }
        paint(context, bounds)
        return context.makeImage()
    }

    /// What `draw(_:)` draws inside `rect` (in the view's points), into the picture `context`.
    private func paint(_ context: CGContext, _ rect: CGRect) {
        context.saveGState()
        if isFlipped {
            context.translateBy(x: 0, y: bounds.height)
            context.scaleBy(x: 1, y: -1)
        }
        if rect != bounds { context.clip(to: rect) }
        NSGraphicsContext.saveGraphicsState()
        NSGraphicsContext.current = NSGraphicsContext(cgContext: context, flipped: isFlipped)
        effectiveAppearance.performAsCurrentDrawingAppearance { draw(rect) }
        NSGraphicsContext.restoreGraphicsState()
        context.restoreGState()
    }

    /// A picture `size` points large at `scale`, in the window's colours and the pixel order the
    /// screen uses, so it is shown as it is, not converted again each time it is shown.
    static func context(_ size: CGSize, scale: CGFloat, space: CGColorSpace?) -> CGContext? {
        let w = Int((size.width * scale).rounded(.up)), h = Int((size.height * scale).rounded(.up))
        guard w > 0, h > 0,
              let context = CGContext(data: nil, width: w, height: h, bitsPerComponent: 8, bytesPerRow: 0,
                                      space: space ?? CGColorSpace(name: CGColorSpace.sRGB)!,
                                      bitmapInfo: CGImageAlphaInfo.premultipliedFirst.rawValue | CGBitmapInfo.byteOrder32Little.rawValue)
        else { return nil }
        context.scaleBy(x: scale, y: scale)
        return context
    }
}
