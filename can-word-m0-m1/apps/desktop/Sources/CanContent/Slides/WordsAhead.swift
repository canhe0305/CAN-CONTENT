import AppKit
import CanContentKit
import CanContentCore

/// How a text block of a slide is laid at `scale` view points a slide point, in a box `boxPoints`
/// slide points wide: shared by the still card, the card that edits and `WordsAhead`, so all come to
/// the same words.
///
/// Laid out on the slide, in slide points, and only scaled to the card: the words are the size the
/// user set at every size of the card (no smallest size on screen), the bullet and the gap beside it
/// are the slide's, and the words wrap at a width given on the slide, so their lines break at the
/// same words however wide the card is (the user's wish, 2026-12-15).
struct WordsPlan {
    /// The paragraph's size, in view points.
    let size: CGFloat
    let font: NSFont
    let colour: NSColor
    /// The bullet or number, drawn at the card's size.
    let mark: ListMark?
    /// From the box's left edge to the words, in view points: the mark and the gap, as on the slide.
    let indent: CGFloat
    /// The words' width in view points, beside the mark.
    let width: CGFloat
    /// The words' size in slide points.
    let points: CGFloat
    /// The width the words wrap at, in slide points.
    let wrap: CGFloat

    /// `boxPoints`: the box's width on the slide, in slide points.
    init(_ b: SlideBlock, look: SlideTheme, scale: CGFloat, boxPoints: CGFloat) {
        points = (b.size * 100).rounded() / 100
        size = points * scale
        font = slideFont(b.bold ? look.head : look.font, size: size, bold: b.bold)
        colour = slideColor(b.bold ? look.title : look.ink)
        mark = ListMark(b, font: font, colour: colour)
        let onSlide = ListMark(b, font: slideFont(b.bold ? look.head : look.font, size: points, bold: b.bold), colour: colour)
        let indentPoints = onSlide.map { $0.width + 4 } ?? 0
        indent = indentPoints * scale
        width = max(1, (boxPoints - indentPoints) * scale)
        wrap = max(1, boxPoints - indentPoints - SlideWords.inset * 2)
    }
}

/// Slide words laid out ahead, on another thread, for the width the cards are about to take.
///
/// Letting go of the edge gives the cards a new width; on a narrow card the words are kept at least
/// 10 points tall, so their size on the slide changes with the width, and each block has to be made
/// and laid out again: a few milliseconds a card, the most of laying one out. The width is known when
/// the edge is let go, and the cards are laid out some frames later; meanwhile this makes the words
/// of those cards, nearest first, so laying a card out takes them ready (`SlideWords.take`).
final class WordsAhead: @unchecked Sendable {
    static let shared = WordsAhead()

    struct Key: Hashable, Sendable {
        let spans: [SlideSpan]
        let points: CGFloat
        let heading: Bool
        let look: SlideTheme
        let align: String?
        let wide: CGFloat
    }

    /// A block's words to make: as the still card lays it out at `scale`.
    struct Job: Sendable {
        let block: SlideBlock
        let look: SlideTheme
        let scale: CGFloat
        /// The box's width on the slide, in slide points.
        let boxPoints: CGFloat
    }

    final class Ready: @unchecked Sendable {
        let text: NSAttributedString
        let kit: WordsKit
        let wide: CGFloat
        let height: CGFloat
        let baseline: CGFloat
        init(text: NSAttributedString, kit: WordsKit, wide: CGFloat, height: CGFloat, baseline: CGFloat) {
            self.text = text; self.kit = kit; self.wide = wide; self.height = height; self.baseline = baseline
        }
    }

    private let lock = NSLock()
    private var ready: [Key: Ready] = [:]
    private var round = 0
    private let queue = DispatchQueue(label: "app.can.content.words-ahead", qos: .userInitiated)

    /// Makes `jobs` in order, forgetting what an earlier call made and has not been taken.
    func prepare(_ jobs: [Job]) {
        lock.lock()
        round += 1
        let mine = round
        ready.removeAll()
        lock.unlock()
        guard !jobs.isEmpty else { return }
        queue.async { [self] in
            // First the fonts, all at once on the main thread: made with stand-ins, words are wrong.
            let (_, misses) = FontShelf.listing { for job in jobs { _ = Self.text(job) } }
            FontShelf.make(misses)
            for job in jobs {
                guard current(mine) else { return }
                let (made, missed) = FontShelf.listing { Self.make(job) }
                guard let made, missed.asked.isEmpty else { continue }
                lock.lock()
                if round == mine { ready[made.0] = made.1 }
                lock.unlock()
            }
        }
    }

    /// The words for `key`, if they were made; each is given once.
    func take(_ key: Key) -> Ready? {
        lock.lock()
        defer { lock.unlock() }
        return ready.removeValue(forKey: key)
    }

    private func current(_ mine: Int) -> Bool {
        lock.lock()
        defer { lock.unlock() }
        return round == mine
    }

    private static func text(_ job: Job) -> (Key, NSAttributedString)? {
        let b = job.block
        guard b.length > 0 else { return nil }
        let plan = WordsPlan(b, look: job.look, scale: job.scale, boxPoints: job.boxPoints)
        let key = Key(spans: b.runs, points: plan.points, heading: b.bold, look: job.look, align: b.align, wide: plan.wrap)
        return (key, slideWords(b.runs, points: plan.points, heading: b.bold, look: job.look, align: b.align))
    }

    private static func make(_ job: Job) -> (Key, Ready)? {
        guard let (key, text) = text(job) else { return nil }
        let kit = WordsKit(text)
        let height = kit.lay(key.wide)
        return (key, Ready(text: text, kit: kit, wide: key.wide, height: height, baseline: slideFirstBaseline(of: text)))
    }
}
