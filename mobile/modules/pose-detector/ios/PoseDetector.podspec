Pod::Spec.new do |s|
  s.name           = 'PoseDetector'
  s.version        = '1.0.0'
  s.summary        = 'MediaPipe pose landmarks for one frame of a video on the phone'
  s.license        = 'UNLICENSED'
  s.author         = 'RepCheck'
  s.homepage       = 'https://repcheck-q0m4.onrender.com'
  s.platforms      = { :ios => '16.4' }
  s.source         = { :git => '' }
  s.static_framework = true

  s.dependency 'ExpoModulesCore'
  s.dependency 'MediaPipeTasksVision', '0.10.21'

  s.pod_target_xcconfig = { 'DEFINES_MODULE' => 'YES' }
  s.source_files = '**/*.{h,m,swift}'
end
