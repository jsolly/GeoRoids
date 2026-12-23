// The runner's screen: list the sizes it offers, or `swift display.swift 1920 1080` to set one.
import CoreGraphics

let display = CGMainDisplayID()
let options = [kCGDisplayShowDuplicateLowResolutionModes: kCFBooleanTrue] as CFDictionary
let modes = CGDisplayCopyAllDisplayModes(display, options) as? [CGDisplayMode] ?? []
let arguments = CommandLine.arguments.dropFirst().compactMap { Int($0) }
if arguments.count == 2 {
  guard let mode = modes.first(where: { $0.width == arguments[0] && $0.height == arguments[1] })
  else { fatalError("no such size") }
  // For the whole session: the simpler CGDisplaySetDisplayMode is undone when this program ends.
  var change: CGDisplayConfigRef?
  CGBeginDisplayConfiguration(&change)
  CGConfigureDisplayWithDisplayMode(change, display, mode, nil)
  print("set:", CGCompleteDisplayConfiguration(change, .forSession) == .success)
}
let now = CGDisplayCopyDisplayMode(display)
print("now: \(now?.width ?? 0)x\(now?.height ?? 0) at \(now?.refreshRate ?? 0)")
print(modes.map { "\($0.width)x\($0.height)(\($0.pixelWidth)x\($0.pixelHeight))@\($0.refreshRate)" })
