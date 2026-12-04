"""Listes de mots secrets, choisies à la main (GDD §8).

Chaque liste est une catégorie. Un mot peut apparaître dans plusieurs listes.
Les mots absents du modèle sont signalés puis ignorés par build.py.
"""

# Noms courants : Mot du jour, Libre (facile), Contre-la-montre
COURANT = """
maison voiture chat chien arbre fleur soleil lune étoile mer plage montagne rivière lac forêt
pluie neige vent nuage orage hiver été printemps automne nuit matin soir jour semaine année
pain fromage gâteau chocolat café thé lait vin bière eau pomme orange banane fraise citron
tomate carotte salade soupe pizza sucre sel beurre oeuf poulet poisson viande riz pâtes
table chaise lit porte fenêtre cuisine jardin toit mur escalier lampe miroir clé armoire
livre journal lettre crayon stylo papier cahier école professeur élève classe examen
médecin hôpital maladie santé docteur pharmacie infirmière dentiste
ville village rue route pont gare train avion bateau vélo moto bus métro taxi camion
argent banque travail bureau patron salaire usine magasin marché prix client
famille mère père frère soeur enfant bébé ami mariage anniversaire cadeau fête
musique chanson guitare piano danse concert film cinéma théâtre télévision radio photo
football tennis ballon match équipe stade course natation victoire champion
ordinateur téléphone internet écran clavier jeu robot machine moteur électricité
oiseau poisson cheval vache cochon mouton lapin souris loup lion tigre ours singe serpent
éléphant abeille papillon araignée requin dauphin baleine grenouille tortue renard
roi reine château prince princesse guerre soldat armée épée bouclier trésor pirate
chapeau chaussure robe pantalon chemise manteau lunettes montre bague sac parapluie
feu glace pierre sable or fer bois verre plastique métal diamant
coeur main tête pied oeil bouche nez oreille dent cheveux bras jambe dos sang
bonheur amour peur colère tristesse joie rire sommeil rêve souvenir silence
église prison tribunal police voleur crime juge loi vote président
océan île désert volcan grotte cascade colline vallée prairie jungle
""".split()

# Noms plus rares ou abstraits : Libre (difficile)
DIFFICILE = """
mélancolie nostalgie hérésie paradoxe utopie allégorie métaphore ironie dilemme énigme
labyrinthe crépuscule aurore éclipse comète nébuleuse galaxie constellation météorite
alchimie astrologie philosophie théologie mythologie archéologie géologie anatomie
cathédrale monastère forteresse citadelle mausolée pyramide obélisque
parchemin manuscrit grimoire encrier sablier boussole astrolabe télescope microscope
symphonie opéra sonate requiem ballade fanfare orchestre
tempête ouragan tornade séisme avalanche marée tsunami brouillard givre rosée
vertige insomnie fièvre migraine cicatrice vaccin virus bactérie
démocratie monarchie anarchie révolution dictature empire république
tapisserie mosaïque vitrail fresque sculpture gravure aquarelle
nomade ermite pèlerin chevalier troubadour alchimiste sorcière prophète oracle
trahison vengeance rédemption châtiment serment destin hasard chance gloire honneur
""".split()

# Verbes à l'infinitif : catégorie « verbe »
VERBE = """
manger boire dormir courir marcher nager voler chanter danser lire écrire parler
dessiner peindre construire détruire cuisiner voyager rêver pleurer rire oublier
chercher trouver gagner perdre jouer travailler aimer mentir voler grimper
""".split()

# Adjectifs : catégorie « adjectif »
ADJECTIF = """
rouge bleu vert jaune noir blanc grand petit chaud froid rapide lent heureux triste
beau laid riche pauvre jeune vieux fort doux sucré salé sombre brillant
""".split()

THEMES = {
    "cinema": """film acteur actrice réalisateur scénario caméra cinéma tournage écran
        festival comédie drame western documentaire projecteur studio oscar costume
        décor héros cascadeur bande-annonce spectateur""".split(),
    "cuisine": """recette four casserole poêle couteau fourchette cuillère assiette
        sauce farine levure omelette crêpe tarte gâteau soupe épice poivre cannelle
        vanille chef restaurant boulanger croissant baguette""".split(),
    "sport": """football rugby tennis basket handball natation cyclisme marathon
        athlétisme boxe judo ski surf arbitre but médaille podium entraîneur
        stade raquette ballon champion olympique""".split(),
    "horreur": """fantôme vampire zombie monstre sorcière démon squelette cercueil
        cimetière crâne loup-garou cauchemar hurlement sang malédiction possession
        poupée citrouille araignée ténèbres hanté tombe""".split(),
    "nature": """arbre forêt fleur feuille racine branche mousse champignon rivière
        cascade montagne colline prairie herbe papillon abeille oiseau nid
        renard cerf écureuil hérisson""".split(),
    "musique": """guitare piano violon batterie trompette flûte saxophone harpe
        accordéon chanteur chanson mélodie rythme concert orchestre partition
        note refrain album disque micro""".split(),
    "espace": """planète étoile soleil lune galaxie comète astéroïde fusée astronaute
        satellite orbite télescope univers gravité météorite constellation
        nébuleuse cosmos martien navette""".split(),
    "mer": """océan vague plage sable coquillage crabe homard poisson requin dauphin
        baleine méduse corail algue bateau voilier phare port marin pirate ancre
        île marée""".split(),
}

# Mots retirés du dictionnaire jouable et des indices (GDD §11 : liste noire).
BLACKLIST = """
pute putain salope connard connasse enculé enculer nègre négro bougnoule youpin
pédé tapette gouine bite couille couilles chatte nique niquer baiser branleur
bâtard pétasse grognasse fdp ntm pd tg
""".split()

# Mots jamais choisis comme mot secret (ils restent jouables comme propositions) :
# vulgarité, sexualité, insultes, drogues, sujets trop lourds pour un jeu.
SECRET_EXCLUDE = """
salaud salope ordure enfoiré con conne connerie merde merdier chiotte cul bordel foutre
bite pénis vagin sexe sexuel sexy sperme orgasme érection masturbation fellation sodomie
porno pornographie prostituée prostitution proxénète pute putain catin gigolo strip-tease
homo pédé gouine tapette travelo nègre négro youpin bougnoule bicot raton chinetoque bamboula
drogue drogué cocaïne héroïne cannabis haschich joint shit crack ecstasy overdose dealer
suicide suicidaire viol violeur violé inceste pédophile pédophilie nazi nazisme hitler
génocide holocauste shoah terroriste terrorisme attentat djihad djihadiste kamikaze
esclavagiste lynchage torture tortionnaire bourreau massacre carnage cadavre charogne
avortement fausse-couche euthanasie cancer sida
débile crétin abruti idiot imbécile taré attardé mongol gogol bouffon pétasse grognasse
cocu cocufier bâtard batard fdp ntm pisser chier sucer branler baiser niquer enculer
même quant autre second seconde premier dernier certain tel quel chaque plusieurs aucun nul
sieur bonsoir bonjour salut merci adieu oui non rien tout tant bien mieux pire moindre
out box round script cool sexy ok okay show star fun look
""".split()
