import './ui/styles.css';
import { installGlobalErrorCapture } from './log/logger';
import { renderLobby } from './ui/lobby';
import { startHost } from './ui/hostView';
import { startClient } from './ui/clientView';

installGlobalErrorCapture();
const root = document.getElementById('app')!;

function lobby() {
  document.body.classList.remove('in-game');
  renderLobby(
    root,
    (choice) => {
      document.body.classList.add('in-game');
      startHost(root, choice, lobby);
    },
    (code, alias) => {
      document.body.classList.add('in-game');
      startClient(root, code, alias, lobby);
    },
  );
}
lobby();
