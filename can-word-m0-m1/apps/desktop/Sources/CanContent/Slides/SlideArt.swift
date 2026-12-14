import AppKit
import SwiftUI
import CanContentKit
import CanContentCore

/// A slide shape as drawn: filled (rectangle, rounded rectangle, ellipse) with its border and
/// opacity, or a line or arrow from corner to corner. `flatH`/`flatV`: a straight line through the
/// middle of the box (its stored box is one point thick).
struct ShapeArt: View {
    let shape: SlideShape
    let flatH: Bool
    let flatV: Bool
    let scale: CGFloat

    init(_ block: SlideBlock, scale: CGFloat) {
        shape = block.shape ?? SlideShape(fill: 0xFFFFFF)
        flatH = block.height < 6
        flatV = block.width < 6
        self.scale = scale
    }

    var body: some View {
        let opacity = Double(min(100, max(1, shape.alpha))) / 100
        Canvas { g, size in
            let fill = Color(nsColor: slideColor(shape.fill))
            if shape.line {
                var a = CGPoint(x: 0, y: shape.flip ? size.height : 0)
                var b = CGPoint(x: size.width, y: shape.flip ? 0 : size.height)
                if flatH { (a.y, b.y) = (size.height / 2, size.height / 2) }
                if flatV { (a.x, b.x) = (size.width / 2, size.width / 2) }
                let width = max(0.5, CGFloat(max(1, shape.weight)) * scale)
                if shape.arrow {
                    // The head at the end (or the start, pointing back), the line stopping at its base.
                    let (tip, from) = shape.back ? (a, b) : (b, a)
                    let dx = tip.x - from.x, dy = tip.y - from.y, len = max(0.001, hypot(dx, dy))
                    let ux = dx / len, uy = dy / len
                    let head = min(len * 0.6, max(6 * scale, width * 3.2))
                    let base = CGPoint(x: tip.x - ux * head, y: tip.y - uy * head)
                    var shaft = Path(); shaft.move(to: from); shaft.addLine(to: base)
                    g.stroke(shaft, with: .color(fill), lineWidth: width)
                    var tri = Path()
                    tri.move(to: tip)
                    tri.addLine(to: CGPoint(x: base.x - uy * head * 0.55, y: base.y + ux * head * 0.55))
                    tri.addLine(to: CGPoint(x: base.x + uy * head * 0.55, y: base.y - ux * head * 0.55))
                    tri.closeSubpath()
                    g.fill(tri, with: .color(fill))
                } else {
                    var line = Path(); line.move(to: a); line.addLine(to: b)
                    g.stroke(line, with: .color(fill), style: StrokeStyle(lineWidth: width, lineCap: .round))
                }
                return
            }
            let rect = CGRect(origin: .zero, size: size)
            let border = shape.stroke.map { _ in CGFloat(max(1, shape.weight)) * scale } ?? 0
            let inner = rect.insetBy(dx: border / 2, dy: border / 2)
            let path: Path = shape.ellipse ? Path(ellipseIn: inner)
                : shape.round ? Path(roundedRect: inner, cornerRadius: min(inner.width, inner.height) * 0.16)
                : Path(inner)
            g.fill(path, with: .color(fill))
            if let stroke = shape.stroke {
                g.stroke(path, with: .color(Color(nsColor: slideColor(stroke))), lineWidth: border)
            }
        }
        .opacity(opacity)
    }
}

/// A slide drawn as it shows, without editing: for thumbnails and for playing the slides.
struct SlideRender: View {
    let model: DemoWorkspace
    let page: Int

    var body: some View {
        let blocks = model.slides.fields(page).filter { !$0.notes }
        let backdrop = blocks.last(where: \.background)?.shape?.fill
        let layered = blocks.enumerated().filter { !$0.element.background && !($0.element.length == 0 && $0.element.role != "image") }
            .sorted { ($0.element.layer, $0.offset) < ($1.element.layer, $1.offset) }.map(\.element)
        let look = model.slides.look
        GeometryReader { proxy in
            let scale = proxy.size.width / 960
            ZStack(alignment: .topLeading) {
                Color(nsColor: slideColor(backdrop ?? look.bg))
                ForEach(layered) { b in
                    let r = model.drawnRect(b)
                    Group {
                        if b.shape != nil {
                            ShapeArt(b, scale: scale)
                        } else if b.role == "image" {
                            if let image = b.imagePath.flatMap({ model.media.image($0) }) {
                                Image(nsImage: image).resizable().interpolation(.medium)
                            } else {
                                Rectangle().fill(shell)
                            }
                        } else if b.role == "table" {
                            SlideTable(block: b, scale: scale, boxPoints: r.width)
                        } else {
                            HStack(alignment: .firstTextBaseline, spacing: 4 * scale) {
                                if b.role == "list" { Text("•") }
                                if b.role == "number" { Text("\(b.number).").monospacedDigit() }
                                RichLabel(spans: b.runs, size: b.size * scale, heading: b.bold, look: look, align: b.align, scale: scale).lined
                            }
                            .font(Font(slideFont(b.bold ? look.head : look.font, size: max(1, b.size * scale), bold: b.bold)))
                            .foregroundStyle(Color(nsColor: slideColor(b.bold ? look.title : look.ink)))
                            .padding(.vertical, 3 * scale)
                        }
                    }
                    .frame(width: r.width * scale, height: r.height * scale, alignment: .topLeading)
                    .offset(x: r.minX * scale, y: r.minY * scale)
                }
            }
            .frame(width: proxy.size.width, height: proxy.size.height, alignment: .topLeading)
            .clipped()
        }
        .aspectRatio(16.0 / 9.0, contentMode: .fit)
        .allowsHitTesting(false)
    }
}
