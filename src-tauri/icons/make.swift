// 由 source.png 重做所有尺寸的圖示：swift src-tauri/icons/make.swift
// 原圖鋪滿 macOS 的圓角方塊（1024 的畫布裡 824），四周留白、下方一點影子。
import CoreGraphics
import Foundation
import ImageIO
import UniformTypeIdentifiers

let here = URL(fileURLWithPath: #filePath).deletingLastPathComponent()
let picture = CGImageSourceCreateImageAtIndex(CGImageSourceCreateWithURL(here.appendingPathComponent("source.png") as CFURL, nil)!, 0, nil)!

func png(_ size: Int) -> Data {
    let g = CGContext(
        data: nil, width: size, height: size, bitsPerComponent: 8, bytesPerRow: 0,
        space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
    let k = CGFloat(size) / 1024
    let square = CGRect(x: 100, y: 100, width: 824, height: 824)
    g.interpolationQuality = .high
    g.scaleBy(x: k, y: k)
    let shape = CGPath(roundedRect: square, cornerWidth: 185, cornerHeight: 185, transform: nil)
    g.saveGState()
    g.setShadow(offset: CGSize(width: 0, height: -10 * k), blur: 28 * k, color: CGColor(gray: 0, alpha: 0.3))
    g.setFillColor(CGColor(srgbRed: 0.93, green: 0.9, blue: 0.89, alpha: 1))
    g.addPath(shape)
    g.fillPath()
    g.restoreGState()
    g.addPath(shape)
    g.clip()
    g.draw(picture, in: square)
    let data = NSMutableData()
    let out = CGImageDestinationCreateWithData(data, UTType.png.identifier as CFString, 1, nil)!
    CGImageDestinationAddImage(out, g.makeImage()!, nil)
    guard CGImageDestinationFinalize(out) else { fatalError("畫不出 \(size)") }
    return data as Data
}
func save(_ data: Data, _ name: String) throws { try data.write(to: here.appendingPathComponent(name)) }
func bytes<T: FixedWidthInteger>(_ n: T) -> Data { withUnsafeBytes(of: n) { Data($0) } }

for (name, size) in [("32x32", 32), ("128x128", 128), ("128x128@2x", 256), ("icon", 1024)] { try save(png(size), "\(name).png") }

// icns 交給系統的 iconutil：最小的兩種要用它自己的格式，直接放 PNG 會變成雜點
let set = FileManager.default.temporaryDirectory.appendingPathComponent("can-\(UUID().uuidString).iconset")
try FileManager.default.createDirectory(at: set, withIntermediateDirectories: true)
for size in [16, 32, 128, 256, 512] {
    try png(size).write(to: set.appendingPathComponent("icon_\(size)x\(size).png"))
    try png(size * 2).write(to: set.appendingPathComponent("icon_\(size)x\(size)@2x.png"))
}
let pack = try Process.run(URL(fileURLWithPath: "/usr/bin/iconutil"), arguments: ["-c", "icns", set.path, "-o", here.appendingPathComponent("icon.icns").path])
pack.waitUntilExit()
try FileManager.default.removeItem(at: set)
guard pack.terminationStatus == 0 else { fatalError("做不出 icon.icns") }

// ico 只是把 PNG 排在一起
let sizes = [16, 24, 32, 48, 64, 256]
var head = bytes(UInt16(0).littleEndian) + bytes(UInt16(1).littleEndian) + bytes(UInt16(sizes.count).littleEndian)
var body = Data()
for size in sizes {
    let data = png(size)
    head += Data([UInt8(size % 256), UInt8(size % 256), 0, 0]) + bytes(UInt16(1).littleEndian) + bytes(UInt16(32).littleEndian)
    head += bytes(UInt32(data.count).littleEndian) + bytes(UInt32(6 + 16 * sizes.count + body.count).littleEndian)
    body += data
}
try save(head + body, "icon.ico")
