/* ========================================================================
   Narvalo Dashboard — interface translations (FR source, EN / ES / DE).
   Exact-phrase dictionary applied to text nodes, titles and placeholders.
   ======================================================================== */
(function () {
  'use strict';
  var LANGS = [['fr', 'Français'], ['en', 'English'], ['es', 'Español'], ['de', 'Deutsch']];
  var D = {
    'FICSIT · Suivi de production': { en: 'FICSIT · Production tracking', es: 'FICSIT · Seguimiento de producción', de: 'FICSIT · Produktionsuebersicht' },
    "Dashboard d'usine": { en: 'Factory dashboard', es: 'Panel de fábrica', de: 'Fabrik-Dashboard' },
    'Chargement de la sauvegarde…': { en: 'Loading save…', es: 'Cargando partida…', de: 'Spielstand wird geladen…' },
    'Vue d’ensemble': { en: 'Overview', es: 'Resumen', de: 'Übersicht' },
    'Électricité': { en: 'Power', es: 'Electricidad', de: 'Strom' },
    'Ressources': { en: 'Resources', es: 'Recursos', de: 'Ressourcen' },
    'Carte des builds': { en: 'Builds map', es: 'Mapa de construcciones', de: 'Baukarte' },
    'Diagnostic': { en: 'Diagnostics', es: 'Diagnóstico', de: 'Diagnose' },
    'Flux de production': { en: 'Production flows', es: 'Flujos de producción', de: 'Produktionsflüsse' },
    'Simulateur': { en: 'Simulator', es: 'Simulador', de: 'Simulator' },
    'Trains & drones': { en: 'Trains & drones', es: 'Trenes y drones', de: 'Züge & Drohnen' },
    'Planificateur': { en: 'Planner', es: 'Planificador', de: 'Planer' },
    'Comparateur': { en: 'Compare', es: 'Comparador', de: 'Vergleicher' },
    'Inventaire': { en: 'Inventory', es: 'Inventario', de: 'Inventar' },
    'Pôles industriels': { en: 'Industrial hubs', es: 'Polos industriales', de: 'Industriezentren' },
    'Déconnexion': { en: 'Log out', es: 'Cerrar sesión', de: 'Abmelden' },
    'Comptes': { en: 'Accounts', es: 'Cuentas', de: 'Konten' },
    'Partage': { en: 'Sharing', es: 'Compartir', de: 'Teilen' },
    'Importer une save': { en: 'Import a save', es: 'Importar partida', de: 'Spielstand importieren' },
    'Connexion': { en: 'Log in', es: 'Iniciar sesión', de: 'Anmelden' },
    'Inscription': { en: 'Sign up', es: 'Registro', de: 'Registrieren' },
    'Identifiant': { en: 'Username', es: 'Usuario', de: 'Benutzername' },
    'Mot de passe': { en: 'Password', es: 'Contraseña', de: 'Passwort' },
    'Se connecter': { en: 'Log in', es: 'Iniciar sesión', de: 'Anmelden' },
    'Créer un compte': { en: 'Create an account', es: 'Crear una cuenta', de: 'Konto erstellen' },
    'Mot de passe (4 caractères minimum)': { en: 'Password (4 characters minimum)', es: 'Contraseña (mínimo 4 caracteres)', de: 'Passwort (mindestens 4 Zeichen)' },
    'Confirmer le mot de passe': { en: 'Confirm password', es: 'Confirmar contraseña', de: 'Passwort bestätigen' },
    "S'inscrire": { en: 'Sign up', es: 'Registrarse', de: 'Registrieren' },
    'Connectez-vous avec votre compte. L’administrateur de l’application ouvre tous les panneaux ; un compte normal accède à son panel ou à celui qu’il a rejoint.': { en: 'Log in with your account. The application administrator opens every panel; a normal account accesses its own panel or one it has joined.', es: 'Inicia sesión con tu cuenta. El administrador de la aplicación abre todos los paneles; una cuenta normal accede a su panel o a uno al que se ha unido.', de: 'Melde dich mit deinem Konto an. Der Anwendungsadministrator sieht alle Panels; ein normales Konto sieht sein eigenes Panel oder eines, dem es beigetreten ist.' },
    'Un compte normal vous donne accès au dashboard. Pour partager votre propre panel, générez ensuite un code dans « Partage » : vous en devenez administrateur (sans être administrateur de l’application).': { en: 'A normal account gives you access to the dashboard. To share your own panel, generate a code in "Sharing": you become its administrator (without becoming an application administrator).', es: 'Una cuenta normal te da acceso al panel. Para compartir tu propio panel, genera un código en «Compartir»: te conviertes en su administrador (sin ser administrador de la aplicación).', de: 'Ein normales Konto gibt dir Zugriff auf das Dashboard. Um dein eigenes Panel zu teilen, erzeuge einen Code unter „Teilen“: Du wirst dessen Administrator (ohne Anwendungsadministrator zu sein).' },
    'Partager ma partie / accéder à un autre dashboard': { en: 'Share my session / access another dashboard', es: 'Compartir mi partida / acceder a otro panel', de: 'Meine Sitzung teilen / auf ein anderes Dashboard zugreifen' },
    'Fermer': { en: 'Close', es: 'Cerrar', de: 'Schließen' },
    '1. Mon panel — partager / devenir administrateur du panel': { en: '1. My panel — share / become panel administrator', es: '1. Mi panel — compartir / ser administrador del panel', de: '1. Mein Panel — teilen / Panel-Administrator werden' },
    'Aucun code actif.': { en: 'No active code.', es: 'Ningún código activo.', de: 'Kein aktiver Code.' },
    'Générer mon code de panel': { en: 'Generate my panel code', es: 'Generar mi código de panel', de: 'Meinen Panel-Code erzeugen' },
    'Révoquer le code': { en: 'Revoke code', es: 'Revocar código', de: 'Code widerrufen' },
    'Révoquer le code': { en: 'Revoke code', es: 'Revocar código', de: 'Code widerrufen' },
    '2. Rejoindre un panel avec un code': { en: '2. Join a panel with a code', es: '2. Unirse a un panel con un código', de: '2. Einem Panel mit einem Code beitreten' },
    'Saisissez le code reçu : vous devenez utilisateur du panel de cette personne.': { en: 'Enter the code you received: you become a user of that person’s panel.', es: 'Introduce el código recibido: te conviertes en usuario del panel de esa persona.', de: 'Gib den erhaltenen Code ein: Du wirst Benutzer des Panels dieser Person.' },
    "Code d'accès reçu": { en: 'Access code received', es: 'Código de acceso recibido', de: 'Erhaltener Zugangscode' },
    'Rejoindre ce panel': { en: 'Join this panel', es: 'Unirse a este panel', de: 'Diesem Panel beitreten' },
    '3. Recevoir les sauvegardes d’un autre dashboard (local)': { en: '3. Receive saves from another dashboard (local)', es: '3. Recibir partidas de otro panel (local)', de: '3. Spielstände eines anderen Dashboards empfangen (lokal)' },
    "Adresse de son dashboard": { en: 'Address of their dashboard', es: 'Dirección de su panel', de: 'Adresse des Dashboards' },
    'Recevoir ses sauvegardes': { en: 'Receive their saves', es: 'Recibir sus partidas', de: 'Deren Spielstände empfangen' },
    'Administration': { en: 'Administration', es: 'Administración', de: 'Verwaltung' },
    'Comptes et accès aux panneaux': { en: 'Accounts and panel access', es: 'Cuentas y acceso a paneles', de: 'Konten und Panel-Zugriff' },
    'Comptes existants': { en: 'Existing accounts', es: 'Cuentas existentes', de: 'Bestehende Konten' },
    'Nouveau compte': { en: 'New account', es: 'Nueva cuenta', de: 'Neues Konto' },
    '(laisser vide pour ne pas le changer)': { en: '(leave empty to keep current)', es: '(déjalo vacío para no cambiarla)', de: '(leer lassen, um es nicht zu ändern)' },
    'Rôle': { en: 'Role', es: 'Rol', de: 'Rolle' },
    'Utilisateur / propriétaire de panel (panneaux choisis)': { en: 'User / panel owner (selected panels)', es: 'Usuario / propietario de panel (paneles elegidos)', de: 'Benutzer / Panel-Besitzer (gewählte Panels)' },
    "Administrateur de l'application (tous les panneaux + comptes)": { en: 'Application administrator (all panels + accounts)', es: 'Administrador de la aplicación (todos los paneles + cuentas)', de: 'Anwendungsadministrator (alle Panels + Konten)' },
    'Panneaux autorisés': { en: 'Allowed panels', es: 'Paneles permitidos', de: 'Erlaubte Panels' },
    'Tout cocher': { en: 'Select all', es: 'Marcar todo', de: 'Alle auswählen' },
    'Tout décocher': { en: 'Clear all', es: 'Desmarcar todo', de: 'Alle abwählen' },
    'Enregistrer le compte': { en: 'Save account', es: 'Guardar cuenta', de: 'Konto speichern' },
    'Effacer le formulaire': { en: 'Clear form', es: 'Borrar formulario', de: 'Formular leeren' },
    "L'usine en un coup d'œil": { en: 'Your factory at a glance', es: 'La fábrica de un vistazo', de: 'Die Fabrik auf einen Blick' },
    "Voir l'électricité": { en: 'View power', es: 'Ver electricidad', de: 'Strom ansehen' },
    'Ouvrir la carte': { en: 'Open the map', es: 'Abrir el mapa', de: 'Karte öffnen' },
    'Mix électrique': { en: 'Power mix', es: 'Mix eléctrico', de: 'Strommix' },
    'Origine de la production': { en: 'Where power comes from', es: 'Origen de la producción', de: 'Herkunft der Erzeugung' },
    'Points chauds': { en: 'Hot spots', es: 'Puntos calientes', de: 'Hotspots' },
    'Top 10 des consommateurs': { en: 'Top 10 consumers', es: 'Top 10 consumidores', de: 'Top 10 Verbraucher' },
    'MW moyens & totaux': { en: 'average & total MW', es: 'MW medios y totales', de: 'Durchschnitt & gesamt MW' },
    "Santé de l'usine": { en: 'Factory health', es: 'Salud de la fábrica', de: 'Fabrikzustand' },
    'Chiffres clés': { en: 'Key figures', es: 'Cifras clave', de: 'Kennzahlen' },
    'Voir les ressources': { en: 'View resources', es: 'Ver recursos', de: 'Ressourcen ansehen' },
    'Explorer les pôles': { en: 'Explore hubs', es: 'Explorar polos', de: 'Zentren erkunden' },
    'Répartition': { en: 'Breakdown', es: 'Reparto', de: 'Aufteilung' },
    'Consommation par catégorie de machines': { en: 'Consumption by machine category', es: 'Consumo por categoría de máquinas', de: 'Verbrauch nach Maschinenkategorie' },
    'Carte': { en: 'Map', es: 'Mapa', de: 'Karte' },
    'Principaux pôles industriels': { en: 'Main industrial hubs', es: 'Principales polos industriales', de: 'Wichtigste Industriezentren' },
    'Toute la carte →': { en: 'Whole map →', es: 'Todo el mapa →', de: 'Ganze Karte →' },
    'Votre usine, à l\'échelle du monde': { en: 'Your factory, at world scale', es: 'Tu fábrica, a escala del mundo', de: 'Deine Fabrik in Weltmaßstab' },
    'Étages affichés': { en: 'Displayed floors', es: 'Plantas mostradas', de: 'Angezeigte Etagen' },
    'Tous les étages': { en: 'All floors', es: 'Todas las plantas', de: 'Alle Etagen' },
    'Isoler': { en: 'Isolate', es: 'Aislar', de: 'Isolieren' },
    'Vue éclatée : non': { en: 'Exploded view: off', es: 'Vista explotada: no', de: 'Explosionsansicht: aus' },
    'Vue éclatée : oui': { en: 'Exploded view: on', es: 'Vista explotada: sí', de: 'Explosionsansicht: an' },
    'Légende': { en: 'Legend', es: 'Leyenda', de: 'Legende' },
    'Câble électrique': { en: 'Power cable', es: 'Cable eléctrico', de: 'Stromkabel' },
    'Tapis convoyeur': { en: 'Conveyor belt', es: 'Cinta transportadora', de: 'Förderband' },
    'Tuyau': { en: 'Pipe', es: 'Tubería', de: 'Rohr' },
    'Hyper-tube': { en: 'Hypertube', es: 'Hipertubo', de: 'Hyperröhre' },
    'Fondation': { en: 'Foundation', es: 'Cimiento', de: 'Fundament' },
    'Mur': { en: 'Wall', es: 'Pared', de: 'Wand' },
    'Bilan de la zone': { en: 'Area summary', es: 'Balance de la zona', de: 'Bereichsbilanz' },
    'Entrées': { en: 'Inputs', es: 'Entradas', de: 'Eingänge' },
    'Sorties': { en: 'Outputs', es: 'Salidas', de: 'Ausgänge' },
    'Pastilles': { en: 'Badges', es: 'Marcadores', de: 'Markierungen' },
    'Câbles': { en: 'Cables', es: 'Cables', de: 'Kabel' },
    'Fondations': { en: 'Foundations', es: 'Cimientos', de: 'Fundamente' },
    'Murs': { en: 'Walls', es: 'Paredes', de: 'Wände' },
    'Calques': { en: 'Layers', es: 'Capas', de: 'Ebenen' },
    'Tout': { en: 'All', es: 'Todo', de: 'Alle' },
    'Épuré': { en: 'Clean', es: 'Limpio', de: 'Aufgeräumt' },
    'Constructions': { en: 'Buildings', es: 'Construcciones', de: 'Gebäude' },
    'Réseaux (tracés)': { en: 'Networks (paths)', es: 'Redes (trazos)', de: 'Netzwerke (Wege)' },
    'Machines': { en: 'Machines', es: 'Máquinas', de: 'Maschinen' },
    'Générateurs & batteries': { en: 'Generators & batteries', es: 'Generadores y baterías', de: 'Generatoren & Batterien' },
    'Poteaux & interrupteurs': { en: 'Poles & switches', es: 'Postes e interruptores', de: 'Masten & Schalter' },
    'Logistique': { en: 'Logistics', es: 'Logística', de: 'Logistik' },
    'Transport': { en: 'Transport', es: 'Transporte', de: 'Transport' },
    'Murs & toits': { en: 'Walls & roofs', es: 'Paredes y tejados', de: 'Wände & Dächer' },
    'Décor, panneaux & éclairage': { en: 'Decor, signs & lighting', es: 'Decoración, carteles e iluminación', de: 'Deko, Schilder & Beleuchtung' },
    'Tapis convoyeurs': { en: 'Conveyor belts', es: 'Cintas transportadoras', de: 'Förderbänder' },
    'Tuyaux': { en: 'Pipes', es: 'Tuberías', de: 'Rohre' },
    'Rails': { en: 'Rails', es: 'Vías', de: 'Schienen' },
    'Hyper-tubes': { en: 'Hypertubes', es: 'Hipertubos', de: 'Hyperröhren' },
    'Câbles électriques': { en: 'Power cables', es: 'Cables eléctricos', de: 'Stromkabel' },
    'Pôles industriels ': { en: 'Industrial hubs ', es: 'Polos industriales ', de: 'Industriezentren ' },
    'Tous les panneaux': { en: 'All panels', es: 'Todos los paneles', de: 'Alle Panels' },
    'Voir sur la carte': { en: 'Show on map', es: 'Ver en el mapa', de: 'Auf Karte zeigen' },
    'Voir en 3D': { en: 'View in 3D', es: 'Ver en 3D', de: 'In 3D ansehen' },
    'Comparer': { en: 'Compare', es: 'Comparar', de: 'Vergleichen' },
    'Réinitialiser': { en: 'Reset', es: 'Restablecer', de: 'Zurücksetzen' },
    'Fermer la fenêtre': { en: 'Close window', es: 'Cerrar ventana', de: 'Fenster schließen' }
  };
  Object.assign(D, {
    'Générateurs': { en: 'Generators', es: 'Generadores', de: 'Generatoren' },
    'Carburants & eau': { en: 'Fuels & water', es: 'Combustibles y agua', de: 'Brennstoffe & Wasser' },
    'Détail par ressource': { en: 'Details by resource', es: 'Detalle por recurso', de: 'Details pro Ressource' },
    'Consommation de chaque ressource': { en: 'Consumption of each resource', es: 'Consumo de cada recurso', de: 'Verbrauch jeder Ressource' },
    'Ressource': { en: 'Resource', es: 'Recurso', de: 'Ressource' },
    'Type': { en: 'Type', es: 'Tipo', de: 'Typ' },
    'Consommation totale': { en: 'Total consumption', es: 'Consumo total', de: 'Gesamtverbrauch' },
    'dont usines': { en: 'of which factories', es: 'de fábricas', de: 'davon Fabriken' },
    'dont générateurs': { en: 'of which generators', es: 'de generadores', de: 'davon Generatoren' },
    'Production par recettes': { en: 'Production from recipes', es: 'Producción por recetas', de: 'Produktion durch Rezepte' },
    'Chaîne de production': { en: 'Production chain', es: 'Cadena de producción', de: 'Produktionskette' },
    'Détail des recettes actives': { en: 'Active recipe details', es: 'Detalle de recetas activas', de: 'Aktive Rezeptdetails' },
    'Recette': { en: 'Recipe', es: 'Receta', de: 'Rezept' },
    'Machine': { en: 'Machine', es: 'Máquina', de: 'Maschine' },
    'Cycles / min': { en: 'Cycles / min', es: 'Ciclos / min', de: 'Zyklen / min' },
    'Entrées / min': { en: 'Inputs / min', es: 'Entradas / min', de: 'Eingänge / min' },
    'Sorties / min': { en: 'Outputs / min', es: 'Salidas / min', de: 'Ausgänge / min' },
    "Ce qui ne fonctionne pas dans l'usine": { en: 'What is not working in the factory', es: 'Lo que no funciona en la fábrica', de: 'Was in der Fabrik nicht funktioniert' },
    'Recommandations': { en: 'Recommendations', es: 'Recomendaciones', de: 'Empfehlungen' },
    'Par où commencer': { en: 'Where to start', es: 'Por dónde empezar', de: 'Wo anfangen' },
    'Détail': { en: 'Details', es: 'Detalle', de: 'Details' },
    'Machines concernées': { en: 'Affected machines', es: 'Máquinas afectadas', de: 'Betroffene Maschinen' },
    'Problème': { en: 'Issue', es: 'Problema', de: 'Problem' },
    'Productivité': { en: 'Productivity', es: 'Productividad', de: 'Produktivität' },
    'Impact estimé': { en: 'Estimated impact', es: 'Impacto estimado', de: 'Geschätzte Auswirkung' },
    'Position': { en: 'Position', es: 'Posición', de: 'Position' },
    'Réseau électrique': { en: 'Power network', es: 'Red eléctrica', de: 'Stromnetz' },
    'Circuits': { en: 'Circuits', es: 'Circuitos', de: 'Stromkreise' },
    'Circuit': { en: 'Circuit', es: 'Circuito', de: 'Stromkreis' },
    'Production': { en: 'Production', es: 'Producción', de: 'Produktion' },
    'Consommation': { en: 'Consumption', es: 'Consumo', de: 'Verbrauch' },
    'Charge': { en: 'Load', es: 'Carga', de: 'Last' },
    'Batteries': { en: 'Batteries', es: 'Baterías', de: 'Batterien' },
    'Principaux consommateurs': { en: 'Main consumers', es: 'Principales consumidores', de: 'Größte Verbraucher' },
    "D'où vient un produit, où va-t-il ?": { en: 'Where does a product come from, where does it go?', es: '¿De dónde viene un producto y a dónde va?', de: 'Woher kommt ein Produkt, wohin geht es?' },
    'Voir les machines sur la carte': { en: 'Show machines on map', es: 'Ver máquinas en el mapa', de: 'Maschinen auf Karte zeigen' },
    'Simulateur énergétique': { en: 'Power simulator', es: 'Simulador energético', de: 'Stromsimulator' },
    'Tester un scénario sans toucher à la sauvegarde': { en: 'Test a scenario without touching the save', es: 'Probar un escenario sin tocar la partida', de: 'Szenario testen, ohne den Spielstand zu ändern' },
    'Parcs de production': { en: 'Generation fleet', es: 'Parques de producción', de: 'Erzeugungsparks' },
    'Générateur': { en: 'Generator', es: 'Generador', de: 'Generator' },
    'Présents': { en: 'Present', es: 'Presentes', de: 'Vorhanden' },
    'Actifs': { en: 'Active', es: 'Activos', de: 'Aktiv' },
    'MW / unité': { en: 'MW / unit', es: 'MW / unidad', de: 'MW / Einheit' },
    'Scénario': { en: 'Scenario', es: 'Escenario', de: 'Szenario' },
    'Ajouter': { en: 'Add', es: 'Añadir', de: 'Hinzufügen' },
    "Charge de l'usine :": { en: 'Factory load:', es: 'Carga de la fábrica:', de: 'Fabriklast:' },
    'actuelle': { en: 'current', es: 'actual', de: 'aktuell' },
    'tout le parc au maximum': { en: 'whole fleet at maximum', es: 'todo el parque al máximo', de: 'gesamter Park auf Maximum' },
    'personnalisée': { en: 'custom', es: 'personalizada', de: 'benutzerdefiniert' },
    'Résultat': { en: 'Result', es: 'Resultado', de: 'Ergebnis' },
    'Bilan du scénario': { en: 'Scenario balance', es: 'Balance del escenario', de: 'Szenariobilanz' },
    'Logistique': { en: 'Logistics', es: 'Logística', de: 'Logistik' },
    'Trains et drones': { en: 'Trains and drones', es: 'Trenes y drones', de: 'Züge und Drohnen' },
    'Ferroviaire': { en: 'Rail', es: 'Ferroviario', de: 'Schiene' },
    'Horaires': { en: 'Timetables', es: 'Horarios', de: 'Fahrpläne' },
    'Ligne': { en: 'Line', es: 'Línea', de: 'Linie' },
    'Gares desservies': { en: 'Served stations', es: 'Estaciones servidas', de: 'Bediente Bahnhöfe' },
    'Trains': { en: 'Trains', es: 'Trenes', de: 'Züge' },
    'Drones': { en: 'Drones', es: 'Drones', de: 'Drohnen' },
    'Liaisons': { en: 'Links', es: 'Enlaces', de: 'Verbindungen' },
    'Station': { en: 'Station', es: 'Estación', de: 'Station' },
    'Liaison': { en: 'Link', es: 'Enlace', de: 'Verbindung' },
    'Derniers voyages': { en: 'Latest trips', es: 'Últimos viajes', de: 'Letzte Fahrten' },
    'Carburant': { en: 'Fuel', es: 'Combustible', de: 'Brennstoff' },
    'Combien de machines pour un objectif de production ?': { en: 'How many machines for a production target?', es: '¿Cuántas máquinas para un objetivo de producción?', de: 'Wie viele Maschinen für ein Produktionsziel?' },
    'surcadencage 250 %': { en: '250% overclocking', es: 'sobrefrecuencia 250 %', de: '250 % Übertaktung' },
    'Voir le flux dans le graphe': { en: 'Show flow in graph', es: 'Ver flujo en el grafo', de: 'Fluss im Diagramm zeigen' },
    'Étage': { en: 'Floor', es: 'Planta', de: 'Ebene' },
    'Puissance': { en: 'Power', es: 'Potencia', de: 'Leistung' },
    'Évolution entre deux sauvegardes': { en: 'Changes between two saves', es: 'Evolución entre dos partidas', de: 'Entwicklung zwischen zwei Spielständen' },
    'Choisissez deux sauvegardes puis cliquez sur « Comparer ».': { en: 'Choose two saves then click "Compare".', es: 'Elige dos partidas y pulsa «Comparar».', de: 'Wähle zwei Spielstände und klicke auf „Vergleichen“.' },
    'Inventaire global': { en: 'Global inventory', es: 'Inventario global', de: 'Gesamtinventar' },
    'Où sont stockées vos ressources ?': { en: 'Where are your resources stored?', es: '¿Dónde están almacenados tus recursos?', de: 'Wo sind deine Ressourcen gelagert?' },
    'Emplacements': { en: 'Locations', es: 'Ubicaciones', de: 'Standorte' },
    'Tous les emplacements': { en: 'All locations', es: 'Todas las ubicaciones', de: 'Alle Standorte' },
    'Emplacement': { en: 'Location', es: 'Ubicación', de: 'Standort' },
    'Contenu': { en: 'Contents', es: 'Contenido', de: 'Inhalt' },
    'Total': { en: 'Total', es: 'Total', de: 'Gesamt' },
    'Pôle': { en: 'Hub', es: 'Polo', de: 'Zentrum' },
    'Réserves': { en: 'Reserves', es: 'Reservas', de: 'Bestände' },
    'Ressources stockées': { en: 'Stored resources', es: 'Recursos almacenados', de: 'Gelagerte Ressourcen' },
    'Stock total': { en: 'Total stock', es: 'Stock total', de: 'Gesamtbestand' },
    'Statut': { en: 'Status', es: 'Estado', de: 'Status' },
    'Par pôle': { en: 'By hub', es: 'Por polo', de: 'Nach Zentrum' },
    'Réserves par pôle industriel': { en: 'Reserves by industrial hub', es: 'Reservas por polo industrial', de: 'Bestände nach Industriezentrum' },
    'Analyse des pôles industriels': { en: 'Industrial hub analysis', es: 'Análisis de polos industriales', de: 'Analyse der Industriezentren' },
    'Qui produit quoi, et à quel coût ?': { en: 'Who produces what, and at what cost?', es: '¿Quién produce qué y a qué coste?', de: 'Wer produziert was, und zu welchem Preis?' },
    'Électricité consommée': { en: 'Power consumed', es: 'Electricidad consumida', de: 'Verbrauchter Strom' },
    "Machines à l'arrêt": { en: 'Idle machines', es: 'Máquinas paradas', de: 'Stillstehende Maschinen' },
    'Ressources importées': { en: 'Imported resources', es: 'Recursos importados', de: 'Importierte Ressourcen' },
    'Surplus non consommé': { en: 'Unconsumed surplus', es: 'Excedente no consumido', de: 'Nicht verbrauchter Überschuss' },
    'Stockage': { en: 'Storage', es: 'Almacenamiento', de: 'Lagerung' },
    'Lecture': { en: 'Summary', es: 'Lectura', de: 'Kurzfassung' },
    'Votre usine, à l\'échelle du monde': { en: 'Your factory, at world scale', es: 'Tu fábrica, a escala del mundo', de: 'Deine Fabrik in Weltmaßstab' },
    'Chargement de la carte…': { en: 'Loading map…', es: 'Cargando mapa…', de: 'Karte wird geladen…' },
    'Aller': { en: 'Go', es: 'Ir', de: 'Los' },
    'Point sélectionné': { en: 'Selected point', es: 'Punto seleccionado', de: 'Ausgewählter Punkt' },
    'Effacer': { en: 'Clear', es: 'Borrar', de: 'Löschen' },
    'Usine': { en: 'Factory', es: 'Fábrica', de: 'Fabrik' },
    'Monde': { en: 'World', es: 'Mundo', de: 'Welt' },
    'Préparation de la carte…': { en: 'Preparing map…', es: 'Preparando mapa…', de: 'Karte wird vorbereitet…' },
    'Molette : zoom · Glisser : déplacer · Survol : détails · Clic : épingler': { en: 'Wheel: zoom · Drag: pan · Hover: details · Click: pin', es: 'Rueda: zoom · Arrastrar: mover · Pasar: detalles · Clic: fijar', de: 'Rad: Zoom · Ziehen: Verschieben · Zeigen: Details · Klick: Anheften' },
    'Sauvegardes Satisfactory': { en: 'Satisfactory saves', es: 'Partidas de Satisfactory', de: 'Satisfactory-Spielstände' },
    'Importer une sauvegarde': { en: 'Import a save', es: 'Importar una partida', de: 'Spielstand importieren' },
    'Glissez votre sauvegarde ici': { en: 'Drag your save here', es: 'Arrastra tu partida aquí', de: 'Ziehe deinen Spielstand hierher' },
    'ou cliquez pour parcourir': { en: 'or click to browse', es: 'o haz clic para explorar', de: 'oder klicken zum Durchsuchen' },
    'Chargement des parties…': { en: 'Loading sessions…', es: 'Cargando partidas…', de: 'Sitzungen werden geladen…' },
    'Saves importées': { en: 'Imported saves', es: 'Partidas importadas', de: 'Importierte Spielstände' },
    'Chargement des sauvegardes…': { en: 'Loading saves…', es: 'Cargando partidas…', de: 'Spielstände werden geladen…' }
  });
  var lang = 'fr';
  try { lang = localStorage.getItem('narvalo-lang') || 'fr'; } catch (_) { /* stockage indisponible */ }
  if (!D[Object.keys(D)[0]][lang] && lang !== 'fr') lang = 'fr';
  var rev = {};
  function buildReverse() {
    rev = {};
    Object.keys(D).forEach(function (fr) {
      var tr = D[fr][lang];
      if (tr) rev[tr] = fr;
    });
  }
  buildReverse();
  function translateString(s) {
    if (!s || lang === 'fr') return s;
    var trimmed = s.trim();
    if (!trimmed) return s;
    var hit = D[trimmed];
    if (!hit) return s;
    var out = hit[lang] || trimmed;
    return s.replace(trimmed, out);
  }
  function apply(root) {
    if (lang === 'fr') { document.documentElement.lang = 'fr'; return; }
    document.documentElement.lang = lang;
    var walker = document.createTreeWalker(root || document.body, NodeFilter.SHOW_TEXT, {
      acceptNode: function (n) {
        var p = n.parentNode;
        if (!p || /^(SCRIPT|STYLE|TEXTAREA|NOSCRIPT)$/.test(p.nodeName)) return NodeFilter.FILTER_REJECT;
        if (p.closest && p.closest('[data-no-i18n]')) return NodeFilter.FILTER_REJECT;
        return n.nodeValue.trim() ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT;
      }
    });
    var n, list = [];
    while ((n = walker.nextNode())) list.push(n);
    list.forEach(function (node) {
      var v = node.nodeValue;
      var t = v.trim();
      var hit = D[t] || (rev[t] ? D[rev[t]] : null);
      var tr = hit ? (hit[lang] || t) : null;
      if (tr && tr !== t) node.nodeValue = v.replace(t, tr);
      else if (rev[t] && lang !== 'fr' && !D[t]) node.nodeValue = v.replace(t, rev[t]);
    });
    (root || document.body).querySelectorAll('[placeholder],[title]').forEach(function (el) {
      ['placeholder', 'title'].forEach(function (a) {
        var v = el.getAttribute(a); if (!v) return;
        var t = v.trim();
        var hit = D[t]; if (!hit && rev[t]) hit = D[rev[t]];
        if (hit) { var tr = hit[a === 'title' && a === 'title' ? lang : lang]; if (tr) el.setAttribute(a, v.replace(t, tr)); }
      });
    });
  }
  var pending = 0;
  function schedule() {
    if (pending) return;
    pending = requestAnimationFrame(function () { pending = 0; apply(document.body); });
  }
  function setLang(next) {
    try { localStorage.setItem('narvalo-lang', next || 'fr'); } catch (_) {}
    location.reload();
  }
  window.I18N = { t: function (s) { var hit = D[String(s || '').trim()]; return (hit && hit[lang]) || s; }, setLang: setLang, getLang: function () { return lang; }, apply: apply, langs: LANGS };
  document.addEventListener('DOMContentLoaded', function () {
    document.querySelectorAll('select[data-lang-select]').forEach(function (s) {
      s.innerHTML = LANGS.map(function (l) { return '<option value="' + l[0] + '">' + l[1] + '</option>'; }).join('');
      s.value = lang;
      s.addEventListener('change', function () { setLang(s.value); });
    });
    if (lang !== 'fr') apply(document.body);
    var mo = new MutationObserver(function () { if (lang !== 'fr') schedule(); });
    mo.observe(document.body, { childList: true, subtree: true });
  });
})();
