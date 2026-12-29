Pod::Spec.new do |s|
  s.name           = 'DianaSpeech'
  s.version        = '1.0.0'
  s.summary        = 'Local Expo module for native OS speech recognition via Apple Speech framework'
  s.description    = 'Streams live partial and final voice dictation transcripts using native SFSpeechRecognizer (preferring on-device recognition when available) and AVAudioEngine.'
  s.author         = 'Diana'
  s.homepage       = 'https://diana.app'
  s.platforms      = { :ios => '16.4' }
  s.source         = { git: '' }
  s.static_framework = true

  s.dependency 'ExpoModulesCore'
  s.frameworks = 'Speech', 'AVFoundation'

  s.pod_target_xcconfig = {
    'DEFINES_MODULE' => 'YES',
    'SWIFT_COMPILATION_MODE' => 'wholemodule'
  }

  s.source_files = "*.{h,m,mm,swift,hpp,cpp}"
end
