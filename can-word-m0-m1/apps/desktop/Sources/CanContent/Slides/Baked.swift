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
class Baked: NSView {
    private var picture: (image: CGImage?, size: CGSize, scale: CGFloat, version: Int)?
    private var version = 0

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
    func bake() {
        guard let layer else { return }
        let scale = window?.backingScaleFactor ?? 2
        if let p = picture, p.version == version, p.size == bounds.size, p.scale == scale {
            if layer.contents == nil, p.image != nil { show(p.image, scale) }
            return
        }
        let image = render(scale: scale)
        picture = (image, bounds.size, scale, version)
        show(image, scale)
    }

    /// A colour under the picture, filled by the layer.
    var ground: NSColor? { nil }

    private func show(_ image: CGImage?, _ scale: CGFloat) {
        guard let layer else { return }
        var colour: CGColor?
        if let ground { effectiveAppearance.performAsCurrentDrawingAppearance { colour = ground.cgColor } }
        layer.backgroundColor = colour
        layer.contentsScale = scale
        layer.contentsGravity = .topLeft
        layer.contents = image
    }

    override func updateLayer() { bake() }

    /// The picture: by default what `draw(_:)` draws, in the view's points, flipped as the view is.
    func render(scale: CGFloat) -> CGImage? {
        guard let context = Self.context(bounds.size, scale: scale, space: window?.colorSpace?.cgColorSpace) else { return nil }
        if isFlipped {
            context.translateBy(x: 0, y: bounds.height)
            context.scaleBy(x: 1, y: -1)
        }
        NSGraphicsContext.saveGraphicsState()
        NSGraphicsContext.current = NSGraphicsContext(cgContext: context, flipped: isFlipped)
        effectiveAppearance.performAsCurrentDrawingAppearance { draw(bounds) }
        NSGraphicsContext.restoreGraphicsState()
        return context.makeImage()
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
