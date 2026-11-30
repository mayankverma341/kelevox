const backend = process.env.VITE_BACKEND_URL || 'http://127.0.0.1:3000';
export default {
  server: {
    proxy: Object.fromEntries(['/web', '/ride', '/g', '/health'].map(path => [path, backend])),
  },
};
