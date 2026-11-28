import Capacitor
import UIKit

/// The app's web view, with POLITIQUE's own native plugin registered.
class MainViewController: CAPBridgeViewController {
    override open func capacitorDidLoad() {
        bridge?.registerPluginInstance(PolitiqueCallPlugin())
    }
}
