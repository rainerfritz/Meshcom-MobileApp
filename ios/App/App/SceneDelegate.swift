import UIKit
import Capacitor

// UIKit scene life cycle, required for apps built with the iOS 27 SDK.
// The window comes from the Main storyboard named in Info.plist's UIApplicationSceneManifest.
// URL opens and universal links now arrive here instead of in AppDelegate; Capacitor's
// SceneDelegateProxy forwards them to the App plugin (appUrlOpen) as before.
class SceneDelegate: UIResponder, UIWindowSceneDelegate {

    var window: UIWindow?

    func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options connectionOptions: UIScene.ConnectionOptions) {
        SceneDelegateProxy.shared.scene(scene, willConnectTo: session, options: connectionOptions)
    }

    func scene(_ scene: UIScene, openURLContexts URLContexts: Set<UIOpenURLContext>) {
        SceneDelegateProxy.shared.scene(scene, openURLContexts: URLContexts)
    }

    func scene(_ scene: UIScene, continue userActivity: NSUserActivity) {
        SceneDelegateProxy.shared.scene(scene, continue: userActivity)
    }

}
