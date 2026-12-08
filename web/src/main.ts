// Entry point: stock Bootstrap styles and icons, BootstrapVueNext's own component CSS (layout and
// transitions of its components, no theme), then the Vue app (App.vue) with its router.

import 'bootstrap/dist/css/bootstrap.min.css';
import 'bootstrap-icons/font/bootstrap-icons.min.css';
import 'bootstrap-vue-next/dist/bootstrap-vue-next.css';
import { createApp } from 'vue';
import App from './App.vue';
import { createAppRouter, upgradeOldHash } from './router';

upgradeOldHash();
createApp(App).use(createAppRouter()).mount('#app');
