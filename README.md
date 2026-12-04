# Thermots

Jeu de mots sémantique dans le navigateur : tu tapes un mot, le jeu te dit à quel point tu chauffes.
Solo (Mot du jour, Libre, 10 mots, Contre-la-montre, Thème, Défi inversé) et multijoueur entre amis
(Course, Coopération, 10 mots duel).

## Jouer en local

```powershell
python server/server.py
```

Puis ouvrir http://localhost:8137. Le serveur sert le jeu et gère les salons multijoueur
(Python standard ; `pip install numpy` est facultatif mais rend les calculs bien plus rapides).

- Amis sur le même Wi-Fi : `python server/server.py --lan`, puis partager `http://<IP-de-ce-PC>:8137/?salon=CODE`
  (Windows demandera d'autoriser Python dans le pare-feu).
- Le solo marche aussi sans ce serveur (`python -m http.server 8137 --directory web`), mais pas le multi.

## En ligne

- **Solo : GitHub Pages.** Le workflow `.github/workflows/pages.yml` publie le dossier `web/` à chaque push sur `main`
  (Settings > Pages > Source : *GitHub Actions*). Le jeu solo tourne entièrement dans le navigateur.
- **Multijoueur : un serveur Python.** GitHub Pages ne fait tourner aucun serveur. `render.yaml` déploie
  `server/server.py` sur [Render](https://render.com) (offre gratuite : New + > Blueprint > ce dépôt).
  Indiquer ensuite son adresse dans `web/config.js` (`window.THERMOTS_API = 'https://….onrender.com';`) pour que le
  site GitHub Pages l'utilise. Le serveur sert aussi le jeu complet à sa propre adresse.
  Sur l'offre gratuite, le serveur s'endort après 15 min sans visite (réveil ≈ 30 s) et les salons sont effacés au redémarrage.

## Comptes, ranked et admin

- **Comptes** (e-mail + mot de passe, facultatifs) : statistiques par mode, historique, MMR. Mots de passe hachés (scrypt).
- **Ranked** : file d'attente 4 ou 8 joueurs, Course chacun pour soi, 10 min, sans indice, mots des autres cachés.
  Si la file ne se remplit pas, la partie part après 1 min avec les joueurs présents (2 minimum).
  Rangs façon LoL / Valorant : Iron, Bronze, Silver, Gold, Platinum, Emerald, Diamond (divisions IV → I tous les 50 MMR),
  puis Master (1800), Grandmaster (2000), Challenger (2200). Départ à 900 (Silver II), rang affiché après 5 parties de placement.
  MMR : Elo à plusieurs (résultat face à l'attendu selon le MMR des adversaires) + performance (meilleur rang atteint)
  + série de victoires, K plus fort pendant la calibration. Quitter = dernière place et −10.
- **Connexion avec Twitch** (facultative) : compte créé en un clic, ou Twitch lié à un compte e-mail.
- **Mode streamer** : le streamer (compte Twitch lié) ouvre une partie Course ou Coop et partage `?live=sa_chaine` ;
  jusqu'à 500 viewers connectés la rejoignent sur le site. Mots des autres cachés, bandeau du top 30, état diffusé
  une fois par seconde, classement final avec la place de chacun.
- **Classements** : de la semaine (MMR gagné depuis lundi) et général.
- **Tableau de bord admin** (comptes listés dans `ADMIN_EMAILS`) : joueurs, parties, visiteurs, mots les plus durs ou
  proposés, suspension de joueurs, lien de nouveau mot de passe, mots retirés des mots secrets.

Base de données : PostgreSQL (Neon) si `DATABASE_URL` est défini, sinon un fichier SQLite `data/thermots.db` (local).
Variables d'environnement du serveur (Render > Environment) :

| Variable | Rôle |
|---|---|
| `DATABASE_URL` | adresse de connexion Neon `postgresql://…` |
| `ADMIN_EMAILS` | e-mail(s) des comptes admin, séparés par des virgules |
| `SITE_URL` | adresse du jeu, pour les liens envoyés par e-mail |
| `BREVO_API_KEY`, `MAIL_FROM` | envoi des e-mails « mot de passe oublié » via l'API Brevo (Render gratuit bloque le SMTP) |
| `TWITCH_CLIENT_ID`, `TWITCH_CLIENT_SECRET` | connexion avec Twitch. URL de redirection de l'appli : `https://<serveur>/api/auth/twitch/callback` |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS` | autre possibilité pour les e-mails, sur un hébergeur qui autorise le SMTP |

## Multijoueur

Salon privé : code à 4 lettres ou lien `?salon=CODE`, jusqu'à 8 joueurs, un pseudo suffit.

- **Course** : même mot pour tous, le premier qui trouve gagne. Les mots des autres sont visibles (réglable par l'hôte).
- **Coopération** : historique commun, chaque mot affiche son auteur.
- **10 mots duel** : 10 coups chacun, le plus chaud gagne.

Paramètres de l'hôte : mode, mots courants ou rares, thème, limite de temps, indices, mots des autres visibles ou cachés.
Chat et réactions (masquables pour jouer en vocal), reconnexion au rechargement, écran de fin avec classement,
courbe de chacun et « mot le plus à côté de la plaque ».
Le mot secret reste sur le serveur ; 2 mots par seconde maximum.

## Structure

- `web/` : le jeu (HTML/CSS/JS, sans dépendance) et ses données `web/data/` (≈ 17 Mo) :
  `words.txt` (80 000 mots jouables), `vectors.bin` (vecteurs compressés en int8), `secrets.json`
  (≈ 6 800 mots secrets, 26 thèmes). Le navigateur et le serveur calculent les températures à partir des vecteurs.
- `server/server.py` : serveur (jeu + API multijoueur en Server-Sent Events).
- `tools/build.py` : prépare `web/data/` à partir des sources.
- `tools/secrets_bank.py`, `tools/secrets_list.py` : mots écrits à la main (≈ 2 100, réservés au Mot du jour),
  thèmes, liste noire et mots exclus des secrets. Lexique383 ajoute ≈ 4 700 mots fréquents.

## Ajouter des mots / régénérer les données

Les sources ne sont pas versionnées (trop lourdes). Les placer dans `data/` :

- `data/frwac200.bin` : https://embeddings.net/embeddings/frWac_non_lem_no_postag_no_phrase_200_cbow_cut100.bin
- `data/lexique/Lexique383.tsv` : http://www.lexique.org/databases/Lexique383/Lexique383.tsv

Éditer `tools/secrets_bank.py` (une famille de noms dans `THEME_LABELS` devient un thème), puis :

```powershell
cd tools
python build.py
```

## Crédits

- Vecteurs de mots : J.-P. Fauconnier, *French Word Embeddings*, 2015 (CC-BY 3.0).
- Lexique383 : B. New, C. Pallier et al., www.lexique.org (CC BY-SA 4.0).
