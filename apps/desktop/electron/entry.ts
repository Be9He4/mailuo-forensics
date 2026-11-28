import { app } from 'electron';
import { startDesktop } from './main';

void startDesktop().catch((error) => {
  console.error(error);
  app.exit(1);
});
