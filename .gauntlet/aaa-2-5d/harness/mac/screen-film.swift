// Film one rectangle of the screen into memory, then write it out.
//
//   screen-film <stream|input> x y width height pictures out.nv12
//
// Prints "ready" once pictures arrive. Any line on stdin ends the film: the last `pictures` of
// them go to out.nv12 and one JSON line gives each one's wall-clock time in ms. macOS draws the
// screen in its own process, so the filmed browser does no work for the film at all.
// `stream` is ScreenCaptureKit, `input` the older AVCaptureScreenInput.
import AVFoundation
import CoreMedia
import CoreVideo
import Foundation
import ScreenCaptureKit

let arguments = CommandLine.arguments
let numbers = arguments.dropFirst(2).prefix(5).compactMap { Int($0) }
if arguments.count != 8 || numbers.count != 5 {
  fatalError("screen-film <stream|input> x y width height pictures out.nv12")
}
let width = numbers[2]
let height = numbers[3]
let capacity = numbers[4]
let area = CGRect(x: numbers[0], y: numbers[1], width: width, height: height)
let queue = DispatchQueue(label: "pictures", qos: .userInteractive)

final class Film: NSObject, SCStreamOutput, SCStreamDelegate,
  AVCaptureVideoDataOutputSampleBufferDelegate
{
  let size = width * height * 3 / 2
  let ring: UnsafeMutableRawPointer
  var times: [Double]
  var taken = 0
  var unchanged = 0
  // Pictures are stamped by the host clock; the page and the sound by the wall clock.
  let epoch = Date().timeIntervalSince1970 - CMClockGetTime(CMClockGetHostTimeClock()).seconds

  override init() {
    ring = UnsafeMutableRawPointer.allocate(byteCount: size * capacity, alignment: 16384)
    // Touched now, so the first pictures do not pay for the memory.
    memset(ring, 1, size * capacity)
    times = Array(repeating: 0, count: capacity)
  }

  func take(_ buffer: CMSampleBuffer) {
    guard let image = buffer.imageBuffer else {
      unchanged += 1
      return
    }
    CVPixelBufferLockBaseAddress(image, .readOnly)
    defer { CVPixelBufferUnlockBaseAddress(image, .readOnly) }
    var to = ring + size * (taken % capacity)
    for plane in 0..<2 {
      let stride = CVPixelBufferGetBytesPerRowOfPlane(image, plane)
      let from = CVPixelBufferGetBaseAddressOfPlane(image, plane)!
      for row in 0..<(plane == 0 ? height : height / 2) {
        memcpy(to, from + row * stride, width)
        to += width
      }
    }
    times[taken % capacity] = (buffer.presentationTimeStamp.seconds + epoch) * 1000
    if taken == 0 { say("ready") }
    taken += 1
  }

  func stream(_: SCStream, didOutputSampleBuffer buffer: CMSampleBuffer, of _: SCStreamOutputType) {
    take(buffer)
  }

  func stream(_: SCStream, didStopWithError error: Error) { fail(error) }

  func captureOutput(
    _: AVCaptureOutput, didOutput buffer: CMSampleBuffer, from _: AVCaptureConnection
  ) { take(buffer) }

  func write(to path: String) throws {
    FileManager.default.createFile(atPath: path, contents: nil)
    let file = try FileHandle(forWritingTo: URL(fileURLWithPath: path))
    let kept = (max(0, taken - capacity)..<taken).map { $0 % capacity }
    for index in kept {
      try file.write(
        contentsOf: Data(
          bytesNoCopy: ring + size * index, count: size, deallocator: .none))
    }
    try file.close()
    let list = kept.map { String(format: "%.3f", times[$0]) }.joined(separator: ",")
    say("{\"taken\":\(taken),\"unchanged\":\(unchanged),\"times\":[\(list)]}")
  }
}

func say(_ line: String) { FileHandle.standardOutput.write(Data((line + "\n").utf8)) }
func fail(_ error: Error) -> Never {
  FileHandle.standardError.write(Data("screen-film: \(error)\n".utf8))
  exit(1)
}

let film = Film()
var stream: SCStream?
let session = AVCaptureSession()

func startStream() async throws {
  let content = try await SCShareableContent.excludingDesktopWindows(
    false, onScreenWindowsOnly: true)
  let display = content.displays.first { $0.displayID == CGMainDisplayID() }!
  let settings = SCStreamConfiguration()
  settings.sourceRect = area
  settings.width = width
  settings.height = height
  // Asking for exactly 60 makes it skip a picture whenever one comes a hair early.
  settings.minimumFrameInterval = CMTime(value: 1, timescale: 120)
  settings.pixelFormat = kCVPixelFormatType_420YpCbCr8BiPlanarVideoRange
  settings.colorMatrix = CGDisplayStream.yCbCrMatrix_ITU_R_709_2
  settings.colorSpaceName = CGColorSpace.sRGB
  settings.showsCursor = false
  settings.queueDepth = 8
  let filter = SCContentFilter(display: display, excludingWindows: [])
  let made = SCStream(filter: filter, configuration: settings, delegate: film)
  try made.addStreamOutput(film, type: .screen, sampleHandlerQueue: queue)
  try await made.startCapture()
  stream = made
}

func startInput() {
  let input = AVCaptureScreenInput(displayID: CGMainDisplayID())!
  let screen = CGDisplayBounds(CGMainDisplayID())
  // This older API counts from the bottom of the screen.
  input.cropRect = CGRect(
    x: area.minX, y: screen.height - area.maxY, width: area.width, height: area.height)
  input.minFrameDuration = CMTime(value: 1, timescale: 120)
  input.capturesCursor = false
  let output = AVCaptureVideoDataOutput()
  output.videoSettings = [
    kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_420YpCbCr8BiPlanarVideoRange
  ]
  output.alwaysDiscardsLateVideoFrames = false
  output.setSampleBufferDelegate(film, queue: queue)
  session.addInput(input)
  session.addOutput(output)
  session.startRunning()
}

Thread.detachNewThread {
  _ = readLine()
  session.stopRunning()
  stream?.stopCapture { _ in }
  queue.sync {
    do { try film.write(to: arguments[7]) } catch { fail(error) }
  }
  exit(0)
}
if arguments[1] == "input" {
  startInput()
} else {
  Task { do { try await startStream() } catch { fail(error) } }
}
dispatchMain()
