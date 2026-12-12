import './styles.css';
import { AppController } from './ui/AppController.ts';

// Without WebGL the lab still starts, with a lattice view that draws nothing and says why
// (src/ui/AppController.ts createLatticeView; Mike, team chat 196 of 2026-12-12).
window.addEventListener('DOMContentLoaded', () => {
  new AppController();
});
