import React from 'react';
import { createRoot } from 'react-dom/client';
import Appl from './App';

const start = async () => {
  // development in a desktop browser: SQLite on web. Not part of a production build.
  if (import.meta.env.DEV) {
    const { prepareWebDev } = await import('./dev/webDb');
    await prepareWebDev();
  }
  const container = document.getElementById('root');
  const root = createRoot(container!);
  root.render(
    <React.StrictMode>
      <Appl />
    </React.StrictMode>
  );
};

void start();
