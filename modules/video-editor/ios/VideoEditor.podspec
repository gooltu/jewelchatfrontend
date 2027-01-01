Pod::Spec.new do |s|
  s.name           = 'VideoEditor'
  s.version        = '1.0.0'
  s.summary        = 'Joins clipped pieces of videos into one MP4 (JewelChat video editor).'
  s.description    = s.summary
  s.license        = 'MIT'
  s.author         = 'JewelChat'
  s.homepage       = 'https://jewelchat.net'
  s.platforms      = { :ios => '16.4' }
  s.swift_version  = '5.9'
  s.source         = { git: '' }
  s.static_framework = true

  s.dependency 'ExpoModulesCore'

  s.source_files = '**/*.{h,m,swift}'
  s.pod_target_xcconfig = {
    'DEFINES_MODULE' => 'YES',
    'SWIFT_COMPILATION_MODE' => 'wholemodule'
  }
end
