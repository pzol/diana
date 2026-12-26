Pod::Spec.new do |s|
  s.name           = 'DianaHealthConnect'
  s.version        = '1.0.0'
  s.summary        = 'Local Expo module for Apple HealthKit body composition sync'
  s.description    = 'Reads weight, body fat percentage, and lean body mass from Apple HealthKit and writes manual weight readings.'
  s.author         = 'Diana'
  s.homepage       = 'https://diana.app'
  s.platforms      = { :ios => '16.4' }
  s.source         = { git: '' }
  s.static_framework = true

  s.dependency 'ExpoModulesCore'
  s.frameworks = 'HealthKit'

  s.pod_target_xcconfig = {
    'DEFINES_MODULE' => 'YES',
    'SWIFT_COMPILATION_MODE' => 'wholemodule'
  }

  s.source_files = "*.{h,m,mm,swift,hpp,cpp}"
end
