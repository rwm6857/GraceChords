import ExpoModulesCore
import UIKit

public class PerformerKeyboardModule: Module {
  public func definition() -> ModuleDefinition {
    Name("PerformerKeyboard")

    View(PerformerKeyboardView.self) {
      Events("onNavigate")
    }
  }
}

final class PerformerKeyboardView: ExpoView {
  let onNavigate = EventDispatcher()

  override var canBecomeFirstResponder: Bool { true }

  override func didMoveToWindow() {
    super.didMoveToWindow()
    guard window != nil else { return }
    // Let the native stack finish attaching the screen before taking keyboard focus.
    DispatchQueue.main.async { [weak self] in
      guard let self, self.window != nil else { return }
      self.becomeFirstResponder()
    }
  }

  private lazy var navigationCommands: [UIKeyCommand] = [
    UIKeyCommand.inputLeftArrow,
    UIKeyCommand.inputRightArrow,
    "\r"
  ].map { input in
    let command = UIKeyCommand(input: input, modifierFlags: [], action: #selector(navigate(_:)))
    command.allowsAutomaticMirroring = false
    command.wantsPriorityOverSystemBehavior = true
    return command
  }

  override var keyCommands: [UIKeyCommand]? {
    canNavigate ? navigationCommands : super.keyCommands
  }

  private var canNavigate: Bool {
    guard window?.isKeyWindow == true else { return false }
    // React Navigation handles route focus. Native alerts and share controllers
    // can cover the screen without changing that focus.
    var responder = next
    while let current = responder {
      if let controller = current as? UIViewController, controller.presentedViewController != nil {
        return false
      }
      responder = current.next
    }
    return true
  }

  @objc private func navigate(_ command: UIKeyCommand) {
    guard canNavigate else { return }
    onNavigate(["direction": command.input == UIKeyCommand.inputLeftArrow ? "previous" : "next"])
  }
}
