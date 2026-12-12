import CoreGraphics
import Foundation
import ImageIO
import UniformTypeIdentifiers

let directory = URL(fileURLWithPath: CommandLine.arguments[1], isDirectory: true)
try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)

func paint(size: Int) -> CGImage {
    let context = CGContext(
        data: nil, width: size, height: size, bitsPerComponent: 8, bytesPerRow: 0,
        space: CGColorSpace(name: CGColorSpace.sRGB)!,
        bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
    )!
    context.scaleBy(x: CGFloat(size) / 1024, y: CGFloat(size) / 1024)

    func fill(_ rect: CGRect, radius: CGFloat, red: CGFloat, green: CGFloat, blue: CGFloat) {
        context.setFillColor(red: red, green: green, blue: blue, alpha: 1)
        context.addPath(CGPath(roundedRect: rect, cornerWidth: radius, cornerHeight: radius, transform: nil))
        context.fillPath()
    }

    fill(CGRect(x: 85, y: 85, width: 854, height: 854), radius: 190, red: 0.18, green: 0.32, blue: 0.25)
    fill(CGRect(x: 342, y: 333, width: 355, height: 384), radius: 42, red: 0.55, green: 0.66, blue: 0.55)
    fill(CGRect(x: 283, y: 277, width: 355, height: 384), radius: 42, red: 0.97, green: 0.96, blue: 0.90)

    context.setStrokeColor(red: 0.18, green: 0.32, blue: 0.25, alpha: 1)
    context.setLineWidth(31)
    context.setLineCap(.round)
    context.addArc(center: CGPoint(x: 475, y: 468), radius: 104,
                   startAngle: 0.24 * .pi, endAngle: 1.76 * .pi, clockwise: false)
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
