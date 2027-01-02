import AVFoundation
import ExpoModulesCore
import MediaPipeTasksVision
import UIKit

/// Where the body's joints are at one moment of a video file. The same MediaPipe model the website draws its skeleton with.
/// One frame per call: the screen asks again only when the last answer is back, so a slow phone skips frames instead of queueing them.
public class PoseDetectorModule: Module {
  private let queue = DispatchQueue(label: "repcheck.pose-detector", qos: .userInitiated)
  private var landmarker: PoseLandmarker?
  private var modelPath: String?
  private var generator: AVAssetImageGenerator?
  private var videoUri: String?

  public func definition() -> ModuleDefinition {
    Name("PoseDetector")

    AsyncFunction("poseAt") { (video: String, model: String, seconds: Double) -> [String: Any]? in
      guard let videoUrl = URL(string: video), let modelUrl = URL(string: model) else { return nil }
      let detector = try self.detector(modelUrl.path)
      let frames = self.frames(video, videoUrl)
      let time = CMTime(seconds: max(0, seconds), preferredTimescale: 600)
      let frame = try frames.copyCGImage(at: time, actualTime: nil)
      let result = try detector.detect(image: try MPImage(uiImage: UIImage(cgImage: frame)))
      let points = (result.landmarks.first ?? []).map { point in
        [Double(point.x), Double(point.y), point.visibility?.doubleValue ?? 1]
      }
      return ["width": frame.width, "height": frame.height, "points": points]
    }.runOnQueue(queue)

    AsyncFunction("release") {
      self.landmarker = nil
      self.modelPath = nil
      self.generator = nil
      self.videoUri = nil
    }.runOnQueue(queue)
  }

  private func detector(_ path: String) throws -> PoseLandmarker {
    if let landmarker, modelPath == path { return landmarker }
    let options = PoseLandmarkerOptions()
    options.baseOptions.modelAssetPath = path
    options.runningMode = .image
    options.numPoses = 1
    let made = try PoseLandmarker(options: options)
    landmarker = made
    modelPath = path
    return made
  }

  private func frames(_ uri: String, _ url: URL) -> AVAssetImageGenerator {
    if let generator, videoUri == uri { return generator }
    let made = AVAssetImageGenerator(asset: AVURLAsset(url: url))
    made.appliesPreferredTrackTransform = true
    made.maximumSize = CGSize(width: 640, height: 640)
    let slack = CMTime(value: 1, timescale: 30)
    made.requestedTimeToleranceBefore = slack
    made.requestedTimeToleranceAfter = slack
    generator = made
    videoUri = uri
    return made
  }
}
