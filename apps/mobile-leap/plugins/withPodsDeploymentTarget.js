// Raise every CocoaPods target to at least iOS 15.1 (React Native's minimum).
//
// Xcode 27 fails the build when any target's IPHONEOS_DEPLOYMENT_TARGET is
// below iOS 15. React Native's post_install raises each pod's main target, but
// not the resource bundle targets pods declare (FBLPromises_Privacy,
// GoogleSignIn-GoogleSignIn, RNCAsyncStorage_resources and so on), which keep
// the pod's own minimum (9.0 to 13.4). This adds a post_install step that
// raises every target in the Pods project that sets a lower value.

const { withPodfile } = require('expo/config-plugins')

const MIN_IOS = '15.1'
const MARKER = '# [withPodsDeploymentTarget]'

module.exports = function withPodsDeploymentTarget (config) {
  return withPodfile(config, (podfileConfig) => {
    const contents = podfileConfig.modResults.contents
    if (contents.includes(MARKER)) return podfileConfig

    const hook = /post_install do \|installer\|\n/
    if (!hook.test(contents)) {
      throw new Error('withPodsDeploymentTarget: no post_install block found in the Podfile')
    }

    const snippet = [
      `    ${MARKER} Xcode 27 rejects deployment targets below iOS 15`,
      '    installer.pods_project.targets.each do |target|',
      '      target.build_configurations.each do |build_config|',
      "        current = build_config.build_settings['IPHONEOS_DEPLOYMENT_TARGET']",
      `        if current && current.to_f < ${MIN_IOS}`,
      `          build_config.build_settings['IPHONEOS_DEPLOYMENT_TARGET'] = '${MIN_IOS}'`,
      '        end',
      '      end',
      '    end',
      ''
    ].join('\n')

    podfileConfig.modResults.contents = contents.replace(hook, (match) => match + snippet)
    return podfileConfig
  })
}
