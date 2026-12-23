import ScreenCaptureKit
import AppKit
// 只拍一個程式自己的視窗；其他一律不進畫面
let bundle = CommandLine.arguments[1], secs = Double(CommandLine.arguments[2])!, out = CommandLine.arguments[3], h = Double(CommandLine.arguments[4])!
final class Out: NSObject, SCStreamOutput {
  var got: [(Double, CGImage)] = []; let ctx = CIContext()
  func stream(_ s: SCStream, didOutputSampleBuffer b: CMSampleBuffer, of t: SCStreamOutputType) {
    guard let a = CMSampleBufferGetSampleAttachmentsArray(b, createIfNecessary: false) as? [[SCStreamFrameInfo: Any]], let st = a.first?[.status] as? Int, st == SCFrameStatus.complete.rawValue, let p = b.imageBuffer else { return }
    let i = CIImage(cvPixelBuffer: p); if let c = ctx.createCGImage(i, from: i.extent) { got.append((b.presentationTimeStamp.seconds, c)) }
  }
}
let back = CGColor(red: 0.45, green: 0.6, blue: 0.75, alpha: 1)
_ = NSApplication.shared
Task {
  do {
    var app: SCRunningApplication? = nil; var c: SCShareableContent! = nil
    for _ in 0..<100 { c = try await SCShareableContent.excludingDesktopWindows(true, onScreenWindowsOnly: false); app = c.applications.first { $0.bundleIdentifier == bundle }; if app != nil { break }; try await Task.sleep(nanoseconds: 100_000_000) }
    guard let app else { print("沒找到"); exit(1) }
    let d = c.displays[0]; let f = SCContentFilter(display: d, including: [app], exceptingWindows: [])
    let k = SCStreamConfiguration(); k.sourceRect = CGRect(x: Double(d.width) - 420, y: h, width: 420, height: 500); k.width = 420; k.height = 500; k.minimumFrameInterval = CMTime(value: 1, timescale: 120); k.showsCursor = false; k.queueDepth = 8; k.backgroundColor = back
    let o = Out(); let s = SCStream(filter: f, configuration: k, delegate: nil); try s.addStreamOutput(o, type: .screen, sampleHandlerQueue: DispatchQueue(label: "f")); try await s.startCapture()
    try await Task.sleep(nanoseconds: UInt64(secs * 1e9)); try await s.stopCapture()
    let t0 = o.got.first?.0 ?? 0
    for (t, i) in o.got { let r = NSBitmapImageRep(cgImage: i); try r.representation(using: .png, properties: [:])!.write(to: URL(fileURLWithPath: "\(out)/\(String(format: "%06d", Int((t - t0) * 1000))).png")) }
    print(o.got.count, "格"); exit(0)
  } catch { print("錯", error); exit(1) }
}
RunLoop.main.run()
