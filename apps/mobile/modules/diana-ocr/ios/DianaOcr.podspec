Pod::Spec.new do |s|
  s.name           = 'DianaOcr'
  s.version        = '1.0.0'
  s.summary        = 'Local Expo module for on-device Polish/EU nutrition label OCR via Apple Vision'
  s.description    = 'Runs VNRecognizeTextRequest (pl-PL, en-US) strictly on-device and returns ordered text lines with normalized bounding boxes.'
  s.author         = 'Diana'
  s.homepage       = 'https://diana.app'
  s.platforms      = { :ios => '16.4' }
  s.source         = { git: '' }
  s.static_framework = true

  s.dependency 'ExpoModulesCore'
  s.frameworks = 'Vision', 'UIKit', 'ImageIO'

  s.pod_target_xcconfig = {
    'DEFINES_MODULE' => 'YES',
    'SWIFT_COMPILATION_MODE' => 'wholemodule'
  }

  s.source_files = "*.{h,m,mm,swift,hpp,cpp}"
end
