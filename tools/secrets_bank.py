"""Grande banque de mots secrets, écrite à la main et rangée par familles.

- Chaque famille de NOMS est fusionnée dans la réserve générale ; build.py classe
  chaque mot en « courant » ou « difficile » selon sa fréquence dans le corpus.
- Les familles listées dans THEME_LABELS deviennent aussi des thèmes jouables.
- Les mots absents du modèle, trop rares ou en liste noire sont ignorés au pré-calcul.
- Écrire « oe » au lieu de « œ » (le corpus l'écrit ainsi).
"""

THEME_LABELS = {
    "cinema": "Cinéma", "cuisine": "Cuisine", "sport": "Sport", "horreur": "Horreur",
    "nature": "Nature", "musique": "Musique", "espace": "Espace", "mer": "Mer",
    "animaux": "Animaux", "metiers": "Métiers", "corps": "Corps humain", "maison": "Maison",
    "vetements": "Vêtements", "transports": "Transports", "fantastique": "Fantastique",
    "histoire": "Histoire", "technologie": "Technologie", "emotions": "Émotions",
    "fruits": "Fruits et légumes", "meteo": "Météo", "ecole": "École", "ville": "Ville",
    "art": "Art", "sante": "Santé", "jeux": "Jeux et loisirs", "voyage": "Voyage",
}

NOMS = {
    "animaux": """
chat chien cheval vache cochon mouton chèvre lapin poule coq canard oie dinde âne mulet taureau
veau agneau poussin souris rat hamster cobaye écureuil hérisson taupe castor loutre blaireau
renard loup ours lynx sanglier cerf biche chevreuil élan bison lion tigre panthère léopard
guépard jaguar puma hyène zèbre girafe éléphant rhinocéros hippopotame chameau dromadaire lama
kangourou koala panda gorille chimpanzé singe babouin lémurien paresseux tatou fourmilier
chauve-souris aigle faucon vautour hibou chouette corbeau pie pigeon moineau merle mésange
rossignol hirondelle perroquet perruche pélican flamant cigogne héron cygne mouette goéland
albatros manchot pingouin autruche paon colibri pic toucan serpent vipère couleuvre boa python
cobra lézard iguane caméléon crocodile alligator tortue grenouille crapaud salamandre triton
poisson saumon truite brochet carpe thon sardine maquereau morue requin raie dauphin baleine
orque phoque otarie morse méduse pieuvre calmar crabe homard crevette langouste moule huître
escargot limace ver abeille guêpe frelon bourdon fourmi mouche moustique papillon chenille
libellule coccinelle sauterelle criquet grillon cigale scarabée araignée scorpion tique puce
termite mille-pattes luciole hanneton mante
""",
    "metiers": """
médecin infirmier infirmière chirurgien dentiste pharmacien vétérinaire kiné sage-femme
professeur instituteur enseignant directeur élève étudiant chercheur scientifique ingénieur
architecte avocat juge notaire policier gendarme pompier soldat militaire général capitaine
pilote steward hôtesse chauffeur conducteur mécanicien garagiste plombier électricien maçon
menuisier charpentier peintre couvreur serrurier jardinier paysagiste agriculteur fermier
éleveur berger pêcheur boulanger pâtissier boucher charcutier fromager poissonnier cuisinier
serveur barman sommelier épicier caissier vendeur commerçant marchand libraire bibliothécaire
journaliste écrivain auteur poète romancier éditeur photographe réalisateur acteur comédien
chanteur musicien danseur clown magicien acrobate jongleur sculpteur dessinateur illustrateur
graphiste styliste couturier coiffeur maquilleur esthéticien banquier comptable secrétaire
informaticien programmeur développeur technicien ouvrier artisan facteur livreur déménageur
concierge gardien vigile détective espion astronaute explorateur guide moniteur entraîneur
arbitre athlète footballeur cuisinière nounou psychologue avocate traducteur interprète
douanier diplomate ministre maire député sénateur président roi reine empereur pape prêtre
moine curé rabbin imam bûcheron forgeron potier tisserand cordonnier horloger bijoutier
""",
    "corps": """
tête visage front oeil yeux sourcil cil paupière nez narine bouche lèvre langue dent gencive
menton joue oreille cou gorge nuque épaule bras coude poignet main doigt pouce ongle paume
poitrine ventre nombril dos colonne hanche fesse cuisse genou jambe mollet cheville pied orteil
talon peau poil cheveu barbe moustache crâne cerveau coeur poumon foie estomac intestin rein
vessie muscle os squelette côte articulation tendon nerf veine artère sang salive larme sueur
souffle respiration pouls squelette rate pancréas thyroïde hormone cellule neurone
""",
    "maison": """
maison appartement immeuble villa chalet cabane château manoir studio grenier cave sous-sol
garage cuisine salon chambre salle couloir entrée escalier palier balcon terrasse véranda
jardin pelouse haie portail clôture boîte toit cheminée mur plafond plancher parquet carrelage
moquette tapis rideau volet fenêtre porte serrure clé poignée sonnette interrupteur prise
ampoule lampe lustre radiateur chauffage climatiseur ventilateur table chaise fauteuil canapé
tabouret banc lit matelas oreiller couverture couette drap armoire placard commode étagère
bibliothèque bureau tiroir miroir horloge réveil cadre tableau vase bougie coussin poubelle
balai serpillière aspirateur éponge seau évier lavabo baignoire douche robinet toilette
lavabo savon serviette brosse peigne frigo réfrigérateur congélateur four micro-ondes cuisinière
lave-linge lave-vaisselle bouilloire grille-pain cafetière mixeur casserole poêle marmite
assiette bol tasse verre fourchette couteau cuillère plateau nappe torchon panier boîte
""",
    "vetements": """
vêtement chemise chemisier t-shirt pull gilet veste blouson manteau imperméable anorak
pantalon jean short jupe robe costume cravate noeud ceinture bretelle chaussette collant
chaussure basket botte sandale pantoufle tong escarpin talon chapeau casquette bonnet béret
écharpe foulard gant moufle lunettes montre bague collier bracelet boucle broche sac sacoche
valise portefeuille parapluie pyjama chemise peignoir maillot bikini uniforme tablier blouse
combinaison smoking tunique cape poncho kimono sari voile capuche poche bouton fermeture
lacet semelle couture tissu laine coton soie lin cuir velours dentelle jean
""",
    "transports": """
voiture auto camion camionnette fourgon bus autobus autocar car tramway métro train locomotive
wagon tgv taxi moto scooter vélo bicyclette trottinette tricycle tracteur ambulance bateau
navire paquebot voilier yacht barque canot kayak pirogue radeau ferry péniche sous-marin
porte-avions avion hélicoptère planeur montgolfière dirigeable fusée navette parachute
deltaplane jet aéroport gare port quai station arrêt route autoroute rue chemin pont tunnel
carrefour rond-point feu parking péage essence carburant moteur roue pneu volant frein
klaxon phare rétroviseur siège ceinture coffre permis billet ticket passager conducteur
""",
    "fantastique": """
dragon licorne fée elfe nain gobelin troll ogre géant sorcier sorcière magicien mage enchanteur
fantôme spectre vampire loup-garou zombie momie démon diable ange sirène centaure minotaure
cyclope griffon phénix pégase hydre chimère golem gnome lutin farfadet korrigan djinn génie
baguette sortilège sort potion grimoire chaudron incantation malédiction prophétie oracle
amulette talisman relique trésor quête royaume château donjon tour labyrinthe épée bouclier
armure chevalier princesse prince roi reine magie enchantement maléfice destin légende mythe
conte fable monstre créature bête
""",
    "histoire": """
préhistoire antiquité moyen-âge renaissance révolution empire royaume république monarchie
pharaon pyramide momie hiéroglyphe gladiateur légion sénat colisée temple oracle chevalier
croisade château seigneur vassal serf paysan noble roi reine empereur impératrice dynastie
couronne trône sceptre armée bataille guerre paix traité alliance conquête invasion siège
rempart forteresse catapulte arbalète épée lance hallebarde canon mousquet musket armure
viking samouraï ninja pirate corsaire explorateur colonie esclavage abolition révolte
barricade guillotine monarque tyran dictateur résistance libération armistice tranchée
archéologue fossile manuscrit parchemin chronique archive musée monument vestige ruine
""",
    "technologie": """
ordinateur portable tablette smartphone téléphone écran clavier souris imprimante scanner
serveur réseau internet wifi câble processeur puce mémoire disque logiciel programme
application algorithme code données fichier dossier base site page navigateur moteur
robot drone capteur batterie chargeur électricité courant circuit antenne satellite radar
laser microscope télescope caméra appareil console manette casque écouteur enceinte
micro haut-parleur radio télévision télécommande vidéo pixel image photo mot-de-passe
virus pirate hacker cryptographie intelligence calculatrice transistor électronique
machine moteur turbine éolienne panneau nucléaire réacteur fusée invention brevet ingénieur
""",
    "emotions": """
joie bonheur tristesse colère peur angoisse anxiété stress honte fierté jalousie envie
amour haine tendresse affection amitié passion désir plaisir douleur souffrance chagrin
mélancolie nostalgie solitude ennui surprise étonnement admiration émerveillement gratitude
reconnaissance espoir désespoir confiance méfiance doute courage lâcheté timidité audace
calme sérénité panique terreur dégoût mépris pitié compassion empathie culpabilité regret
remords soulagement satisfaction déception frustration impatience curiosité enthousiasme
euphorie extase rage fureur rancune vengeance pardon orgueil humilité vanité gêne embarras
""",
    "fruits": """
pomme poire orange citron pamplemousse mandarine clémentine banane fraise framboise myrtille
mûre groseille cassis cerise prune abricot pêche nectarine raisin figue datte ananas mangue
papaye kiwi melon pastèque noix noisette amande châtaigne marron cacahuète pistache coco
grenade litchi goyave carotte pomme-de-terre tomate concombre courgette aubergine poivron
piment oignon ail échalote poireau céleri radis navet betterave chou brocoli épinard
salade laitue endive artichaut asperge haricot petit-pois lentille pois fève maïs citrouille
potiron courge champignon persil basilic thym menthe ciboulette coriandre gingembre
""",
    "meteo": """
soleil pluie neige vent orage tempête ouragan cyclone tornade tonnerre éclair foudre nuage
brouillard brume grêle givre gel verglas rosée averse bruine déluge inondation sécheresse
canicule chaleur froid température thermomètre baromètre arc-en-ciel ciel aube aurore
crépuscule saison printemps été automne hiver climat réchauffement blizzard rafale brise
mousson flocon glaçon congère avalanche bourrasque météo prévision humidité pression
""",
    "ecole": """
école collège lycée université classe cours leçon devoir exercice examen contrôle note
bulletin diplôme baccalauréat cartable trousse stylo crayon gomme règle compas équerre
calculatrice cahier classeur feuille livre manuel dictionnaire tableau craie feutre
professeur maître maîtresse élève camarade récréation cantine préau gymnase bibliothèque
mathématiques français histoire géographie science physique chimie biologie anglais
philosophie dictée récitation rédaction grammaire conjugaison orthographe vocabulaire
alphabet addition soustraction multiplication division fraction géométrie triangle
cercle carré rentrée vacances diplôme concours stage
""",
    "ville": """
ville village quartier banlieue capitale métropole rue avenue boulevard place trottoir
carrefour feu passage immeuble tour gratte-ciel mairie église cathédrale mosquée temple
hôpital école poste banque gare aéroport port marché supermarché magasin boutique boulangerie
pharmacie librairie restaurant café bar hôtel cinéma théâtre musée stade piscine parc jardin
square fontaine statue monument pont tunnel égout lampadaire banc kiosque arrêt station
parking embouteillage circulation piéton foule habitant voisin police caserne prison tribunal
usine bureau chantier grue
""",
    "art": """
art peinture tableau toile pinceau palette chevalet couleur aquarelle gouache fusain pastel
dessin croquis esquisse portrait paysage nature-morte fresque mosaïque vitrail sculpture
statue buste marbre bronze argile poterie céramique gravure estampe photographie collage
musée galerie exposition vernissage chef-d'oeuvre artiste peintre sculpteur architecte
architecture colonne voûte coupole façade style baroque gothique impressionnisme cubisme
surréalisme renaissance perspective lumière ombre contraste cadre atelier muse inspiration
calligraphie origami tapisserie broderie théâtre danse opéra ballet poésie roman
""",
    "sante": """
santé maladie médecin docteur hôpital clinique urgence ambulance infirmier pharmacie
médicament comprimé pilule sirop pommade vaccin piqûre seringue ordonnance consultation
diagnostic symptôme fièvre toux rhume grippe angine bronchite migraine allergie asthme
diabète cancer tumeur infection virus bactérie microbe épidémie pandémie contagion
blessure plaie cicatrice fracture entorse brûlure bleu bosse pansement plâtre béquille
fauteuil opération chirurgie anesthésie radio scanner prise thermomètre stéthoscope
régime sommeil fatigue insomnie stress guérison convalescence rééducation kiné dentiste
""",
    "jeux": """
jeu jouet poupée peluche ballon balle toupie puzzle cube dé carte échecs dames domino
loto bingo cartes poker belote tarot billard fléchette bowling quille marelle cache-cache
console manette joystick partie niveau score record joueur adversaire équipe tournoi
championnat victoire défaite match nul énigme devinette charade rébus mots-croisés sudoku
labyrinthe trésor chasse piste cerf-volant toboggan balançoire manège tourniquet
lego figurine maquette dessin coloriage pâte bricolage collection timbre pétanque boule
""",
    "voyage": """
voyage vacances valise sac passeport visa billet carte boussole guide plan itinéraire
destination aventure excursion randonnée trek croisière safari camping tente caravane
camping-car auberge hôtel gîte refuge chambre réservation réception touriste voyageur
pèlerin nomade explorateur frontière douane aéroport gare port escale correspondance
souvenir carte-postale photo plage montagne désert jungle île océan continent pays
étranger exotisme dépaysement culture langue monnaie change décalage jet-lag horaire
""",
    "general": """
temps heure minute seconde jour nuit semaine mois année siècle époque moment instant
passé présent avenir futur début fin milieu bord coin centre côté haut bas devant derrière
chose objet truc machin outil appareil instrument matière forme taille poids longueur
couleur odeur goût bruit son voix silence cri chant parole mot phrase lettre langue
idée pensée esprit âme raison sens mémoire souvenir rêve cauchemar imagination intelligence
vérité mensonge secret mystère énigme question réponse problème solution erreur faute
chance hasard destin sort risque danger peur sécurité protection liberté justice loi droit
devoir règle ordre désordre chaos paix guerre combat lutte victoire défaite gloire honneur
pouvoir force faiblesse énergie vitesse lenteur mouvement repos travail effort fatigue
argent richesse pauvreté prix valeur trésor fortune dette impôt salaire marché commerce
famille parent enfant bébé fils fille frère soeur oncle tante cousin neveu grand-mère
grand-père mari femme époux couple mariage divorce naissance mort vie vieillesse jeunesse
enfance adolescence ami ennemi voisin inconnu étranger invité hôte foule peuple nation
monde terre univers nature planète pays région ville campagne forêt montagne colline
vallée plaine plateau falaise rocher pierre caillou sable boue poussière terre argile
mer océan lac étang marais rivière fleuve ruisseau source cascade vague marée glacier
feu flamme fumée cendre braise étincelle lumière ombre obscurité ténèbres lueur reflet
eau glace vapeur air vent souffle bulle goutte flaque
or argent fer cuivre bronze acier plomb étain zinc métal diamant rubis émeraude saphir perle
cristal verre plastique papier carton bois charbon pétrole gaz caoutchouc béton brique
livre roman histoire récit conte poème chanson film série émission spectacle concert fête
anniversaire cadeau surprise invitation soirée bal carnaval festival noël pâques réveillon
dimanche lundi matin midi soir minuit aube
religion dieu prière église paradis enfer miracle foi croyance superstition sorcellerie
politique élection vote parti gouvernement ministre état république démocratie dictature
économie entreprise société usine bureau patron employé client marché bourse banque crédit
science physique chimie biologie mathématique théorie expérience découverte invention atome
molécule énergie gravité lumière onde son chaleur électricité magnétisme aimant
nombre chiffre zéro calcul mesure kilo litre mètre degré pourcentage moitié double
cercle carré triangle rectangle ligne point courbe angle spirale sphère cube pyramide
symbole signe drapeau emblème logo marque étiquette affiche panneau message signal
promesse serment contrat accord conflit dispute querelle bagarre duel jeu défi pari
voyageur héros héroïne ennemi traître victime témoin coupable innocent suspect complice
humour blague farce rire sourire larme grimace clin baiser caresse câlin étreinte
""",
}

VERBES = """
manger boire dormir courir marcher nager voler sauter grimper tomber glisser rouler danser
chanter crier pleurer rire sourire parler dire écouter entendre regarder voir sentir toucher
goûter penser croire savoir apprendre comprendre oublier rêver imaginer inventer créer
construire détruire casser réparer couper coller plier ouvrir fermer pousser tirer lancer
attraper porter tenir prendre donner offrir vendre acheter payer voler emprunter prêter
gagner perdre jouer travailler étudier lire écrire dessiner peindre compter calculer
cuisiner cuire laver nettoyer ranger balayer repasser coudre tricoter jardiner planter
arroser cueillir chasser pêcher voyager partir arriver rester attendre chercher trouver
cacher montrer découvrir explorer conduire piloter naviguer camper randonner skier
aimer détester adorer embrasser caresser protéger aider sauver soigner guérir mourir naître
vivre grandir vieillir respirer tousser éternuer bâiller trembler frissonner transpirer
mentir tricher trahir punir pardonner gronder féliciter remercier saluer inviter accueillir
combattre attaquer défendre fuir poursuivre capturer libérer enfermer tuer blesser frapper
brûler geler fondre bouillir chauffer refroidir briller allumer éteindre éclairer
""".split()

ADJECTIFS = """
grand petit gros mince long court large étroit haut bas lourd léger rapide lent fort faible
chaud froid tiède glacé brûlant doux dur mou lisse rugueux sec mouillé humide propre sale
neuf vieux jeune ancien moderne beau joli laid mignon élégant riche pauvre cher gratuit
heureux triste joyeux content fâché furieux calme nerveux timide courageux peureux fier
gentil méchant poli impoli honnête malhonnête sage fou intelligent bête drôle sérieux
rouge bleu vert jaune orange violet rose noir blanc gris marron doré argenté
sucré salé amer acide épicé délicieux savoureux fade parfumé
sombre clair lumineux brillant obscur transparent invisible secret mystérieux étrange bizarre
dangereux sûr fragile solide vide plein rond carré pointu tranchant
sauvage domestique naturel artificiel vivant mort malade fatigué endormi réveillé
célèbre inconnu rare commun unique magique enchanté hanté maudit sacré divin éternel
""".split()
