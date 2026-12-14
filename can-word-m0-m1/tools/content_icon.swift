import CoreGraphics
import Foundation
import ImageIO
import UniformTypeIdentifiers

// CAN CONTENT's app icon, at every size an .iconset needs: the logo
// (apps/desktop/Resources/ContentLogo.png, a sculpture on white) on a white rounded square, as macOS
// icons are drawn: an 824-point square in a 1024-point canvas, with a soft shadow below.
//
//   swift tools/content_icon.swift OUT.iconset [LOGO.png]

let directory = URL(fileURLWithPath: CommandLine.arguments[1], isDirectory: true)
let logoPath = CommandLine.arguments.count > 2 ? CommandLine.arguments[2] : "apps/desktop/Resources/ContentLogo.png"
try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)

guard let source = CGImageSourceCreateWithURL(URL(fileURLWithPath: logoPath) as CFURL, nil),
      let logo = CGImageSourceCreateImageAtIndex(source, 0, nil) else {
    throw CocoaError(.fileReadNoSuchFile, userInfo: [NSFilePathErrorKey: logoPath])
}
// Where the sculpture is in the logo, as fractions of its width and height (top-left origin),
// measured on the picture: it is set in the middle of the square at `fill` of its height.
let sculpture = CGRect(x: 380.0 / 2048, y: 296.0 / 2048, width: 1276.0 / 2048, height: 1472.0 / 2048)
let fill: CGFloat = 0.80

func paint(size: Int) -> CGImage {
    let context = CGContext(
        data: nil, width: size, height: size, bitsPerComponent: 8, bytesPerRow: 0,
        space: CGColorSpace(name: CGColorSpace.sRGB)!,
        bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
    )!
    context.scaleBy(x: CGFloat(size) / 1024, y: CGFloat(size) / 1024)
    context.interpolationQuality = .high

    let square = CGRect(x: 100, y: 100, width: 824, height: 824)
    let shape = CGPath(roundedRect: square, cornerWidth: 185, cornerHeight: 185, transform: nil)

    // The square and its shadow.
    context.saveGState()
    context.setShadow(offset: CGSize(width: 0, height: -10), blur: 28, color: CGColor(gray: 0, alpha: 0.30))
    context.setFillColor(red: 1, green: 1, blue: 1, alpha: 1)
    context.addPath(shape)
    context.fillPath()
    context.restoreGState()

    // The logo inside it, the sculpture centred.
    context.saveGState()
    context.addPath(shape)
    context.clip()
    let side = square.height * fill / sculpture.height
    let centre = CGPoint(x: sculpture.midX, y: sculpture.midY)
    // CoreGraphics counts up from the bottom; the picture's fractions count down from the top.
    let drawn = CGRect(x: square.midX - centre.x * side, y: square.midY - (1 - centre.y) * side, width: side, height: side)
    context.draw(logo, in: drawn)
    context.restoreGState()

    // A hairline round the square, so it holds on a white desktop.
    context.setStrokeColor(red: 0, green: 0, blue: 0, alpha: 0.08)
    context.setLineWidth(2)
    context.addPath(CGPath(roundedRect: square.insetBy(dx: 1, dy: 1), cornerWidth: 184, cornerHeight: 184, transform: nil))
    context.strokePath()
    return context.makeImage()!
}

for base in [16, 32, 128, 256, 512] {
    for scale in [1, 2] {
        let suffix = scale == 2 ? "@2x" : ""
        let url = directory.appendingPathComponent("icon_\(base)x\(base)\(suffix).png")
        let encoder = CGImageDestinationCreateWithURL(url as CFURL, UTType.png.identifier as CFString, 1, nil)!
        CGImageDestinationAddImage(encoder, paint(size: base * scale), nil)
        guard CGImageDestinationFinalize(encoder) else {
            throw CocoaError(.fileWriteUnknown)
        }
    }
}
