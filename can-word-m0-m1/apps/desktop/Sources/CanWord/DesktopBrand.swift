import Foundation

enum DesktopBrand {
    static let hasContentWorkspace = Bundle.main.object(forInfoDictionaryKey: "CANContentWorkspace") as? Bool == true
    static let name = hasContentWorkspace ? "CAN CONTENT" : "CAN WORD"
    static let seriesID = hasContentWorkspace ? "can-content" : "can-word"
    static let urlScheme = hasContentWorkspace ? "cancontent" : "canword"
    static let cliName = hasContentWorkspace ? "canword-engine" : "canword"
}
