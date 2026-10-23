import {createRoot} from 'react-dom/client';import App from './App.jsx';import './styles.css';
const t=localStorage.getItem('theme');if(t)document.documentElement.dataset.theme=t;
createRoot(document.getElementById('root')).render(<App/>);
