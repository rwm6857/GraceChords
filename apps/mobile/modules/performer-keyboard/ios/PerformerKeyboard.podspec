Pod::Spec.new do |s|
  s.name           = 'PerformerKeyboard'
  s.version        = '1.0.0'
  s.summary        = 'Hardware keyboard navigation for GraceChords Performer.'
  s.author         = 'GraceChords'
  s.homepage       = 'https://gracechords.com'
  s.license        = 'MIT'
  s.platforms      = { :ios => '15.1' }
  s.source         = { git: '' }
  s.static_framework = true

  s.dependency 'ExpoModulesCore'
  s.pod_target_xcconfig = { 'DEFINES_MODULE' => 'YES' }
  s.source_files = '*.swift'
end
