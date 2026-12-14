import AppKit
import PDFKit
import UniformTypeIdentifiers
import CanContentKit
import CanContentCore

/// The paper on paper: a PDF to send, or the printer, laid out as the Word view's pages.
extension DemoWorkspace {
    /// Save the paper as a PDF, its pages as the Word view shows them.
    package func exportPDF() {
        guard snapshot != nil, let data = PaperPrint.pdf(self) else { return }
        let panel = NSSavePanel()
        panel.nameFieldStringValue = String(title.prefix(60)).replacingOccurrences(of: "/", with: "-").replacingOccurrences(of: ":", with: "-") + ".pdf"
        panel.allowedContentTypes = [.pdf]
        guard panel.runModal() == .OK, let dest = panel.url else { return }
        do {
            try data.write(to: dest, options: .atomic)
            message = "已匯出 " + dest.lastPathComponent + " · \(PDFDocument(data: data)?.pageCount ?? 0) 頁"
            NSWorkspace.shared.activateFileViewerSelecting([dest])
        } catch { self.error = error.localizedDescription }
    }

    /// Print the paper: the system print sheet, which can also save a PDF.
    package func printPaper() {
        guard snapshot != nil, let data = PaperPrint.pdf(self), let document = PDFDocument(data: data) else { return }
        let info = NSPrintInfo.shared.copy() as! NSPrintInfo
        info.topMargin = 0; info.bottomMargin = 0; info.leftMargin = 0; info.rightMargin = 0
        guard let operation = document.printOperation(for: info, scalingMode: .pageScaleToFit, autoRotate: true) else { return }
        operation.jobTitle = title
        operation.showsPrintPanel = true
        operation.showsProgressPanel = true
        if let window = NSApp.keyWindow {
            operation.runModal(for: window, delegate: nil, didRun: nil, contextInfo: nil)
        } else {
            operation.run()
        }
    }
}
