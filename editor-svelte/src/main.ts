import { mount } from 'svelte';
import '@xyflow/svelte/dist/style.css';
import './styles.css';
import App from './App.svelte';

mount(App, {
  target: document.getElementById('app')!,
});
