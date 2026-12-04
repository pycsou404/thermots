// Adresse du serveur multijoueur (server/server.py).
// Vide : même adresse que le site (cas du serveur Python qui sert aussi le jeu).
// Site sur GitHub Pages : mettre l'adresse du serveur hébergé, par ex. 'https://thermots.onrender.com'.
window.THERMOTS_API = location.hostname.endsWith('github.io') ? 'https://thermots.onrender.com' : '';
