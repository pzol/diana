Pod::Spec.new do |s|
  s.name           = 'DianaWidget'
  s.version        = '1.0.0'
  s.summary        = 'Local Expo module for Diana Home Screen Widget synchronization'
  s.description    = 'Writes daily calorie and macro snapshots to shared App Group storage and reloads WidgetKit timelines.'
  s.author         = 'Diana'
  s.homepage       = 'https://diana.app'
  s.platforms      = { :ios => '16.4' }
  s.source         = { git: '' }
  s.static_framework = true

  s.dependency 'ExpoModulesCore'

  s.pod_target_xcconfig = {
    'DEFINES_MODULE' => 'YES',
    'SWIFT_COMPILATION_MODE' => 'wholemodule'
  }

  s.source_files = "*.{h,m,mm,swift,hpp,cpp}"
end
