import type { Doc } from "./doc-body";

/**
 * The text of the two documents every member accepts. It lives here, apart from the pages that
 * show it, so the sign-up screen can put the same words in a sheet instead of sending someone out
 * to a browser.
 */

const rulesFr: Doc = {
  title: "Règles de la communauté",
  updated: "Version du 6 décembre 2026",
  intro: "POLITIQUE existe pour rapprocher les citoyens et celles et ceux qui les représentent. On peut tout y contester : une décision, un bilan, une promesse. On n'y attaque pas les personnes pour ce qu'elles sont.",
  sections: [
    { h: "1. On débat des idées et des actes", p: ["La critique d'un élu, d'un parti ou d'une institution est libre, y compris quand elle est dure. Elle porte sur des actes, des votes, des déclarations, des résultats."] },
    {
      h: "2. Ce qui est interdit",
      ul: [
        "Les propos haineux, tribalistes, xénophobes ou religieux visant une personne ou un groupe pour son origine, son ethnie, sa région, sa nationalité, sa religion, son sexe ou son handicap.",
        "Les appels à la violence, les menaces et l'intimidation, contre qui que ce soit.",
        "Le harcèlement : s'acharner sur une personne, publier son adresse, son numéro ou des informations privées.",
        "L'usurpation d'identité. Les comptes parodiques sont permis s'ils l'indiquent clairement dans leur nom et leur présentation.",
        "La désinformation électorale : faux résultats, fausses dates ou faux lieux de vote, fausses consignes de la CEI.",
        "L'achat de voix, la vente de cartes d'électeur et toute sollicitation d'argent en échange d'un vote.",
        "Le spam, les faux comptes et les campagnes coordonnées pour gonfler artificiellement un sujet.",
        "Les contenus à caractère sexuel et les images de violence gratuite.",
        "Toute tentative d'accéder au compte ou aux données d'une autre personne, de contourner les protections de la plateforme ou d'en perturber le fonctionnement.",
      ],
    },
    { h: "3. Les comptes vérifiés", p: ["Un badge vert identifie une élue ou un élu, un badge gris une institution, un badge orange un média. Le badge est accordé après vérification d'une pièce d'identité et d'un justificatif de fonction. Il atteste l'identité, pas la justesse de ce qui est publié.", "Les élus s'engagent à répondre eux-mêmes ou par leur équipe déclarée, et à ne pas supprimer une réponse officielle à une interpellation."] },
    { h: "4. Interpellations, promesses et permanences", p: ["Une interpellation est une question publique et précise adressée à un élu. Une promesse suivie doit s'appuyer sur une source : discours, programme, article de presse. Les mises à jour d'une promesse citent elles aussi leur source."] },
    { h: "5. Contexte et vérification des faits", p: ["Les modérateurs et les médias vérifiés peuvent ajouter une étiquette à une publication : contexte, information contestée, fausse information, satire, communication officielle. Une étiquette ne supprime pas la publication : elle éclaire le lecteur."] },
    { h: "6. Signalements et sanctions", p: ["Toute publication, tout profil et tout message peut être signalé. Un membre de l'équipe examine chaque signalement. Selon la gravité, la publication est masquée, le compte est suspendu sept jours, ou le compte est banni. La personne concernée est prévenue par une notification."] },
    { h: "7. Périodes électorales", p: ["Pendant les campagnes et le jour du vote, la modération est renforcée. Les règles de la Commission électorale indépendante et la loi ivoirienne s'appliquent aux contenus publiés ici comme ailleurs."] },
    { h: "8. Une plateforme protégée", p: ["POLITIQUE protège vos échanges et vos données avec un chiffrement et des mesures de sécurité aux standards mondiaux. Le détail figure dans la politique de confidentialité.", "Votre compte s'ouvre avec un code à usage unique, ou avec Google ou Apple. Ne communiquez jamais ce code : l'équipe POLITIQUE ne vous le demandera jamais."] },
  ],
};

const rulesEn: Doc = {
  title: "Community rules",
  updated: "Version of 6 December 2026",
  intro: "POLITIQUE exists to bring citizens closer to the people who represent them. Everything can be challenged here: a decision, a record, a promise. People are not attacked for who they are.",
  sections: [
    { h: "1. Debate ideas and actions", p: ["Criticism of an official, a party or an institution is free, even when it is harsh. It is about actions, votes, statements and results."] },
    {
      h: "2. What is not allowed",
      ul: [
        "Hateful, tribalist, xenophobic or religious attacks on a person or group because of origin, ethnicity, region, nationality, religion, sex or disability.",
        "Calls for violence, threats and intimidation, against anyone.",
        "Harassment: piling on a person, publishing their address, phone number or private information.",
        "Impersonation. Parody accounts are allowed when the name and bio say so clearly.",
        "Election misinformation: fake results, fake voting dates or places, fake instructions from the electoral commission (CEI).",
        "Vote buying, selling voter cards and any request for money in exchange for a vote.",
        "Spam, fake accounts and coordinated campaigns to inflate a topic.",
        "Sexual content and gratuitous violent imagery.",
        "Any attempt to access another person's account or data, to get around the platform's protections or to disrupt how it works.",
      ],
    },
    { h: "3. Verified accounts", p: ["A green badge marks an elected official, a grey badge an institution, an orange badge a media outlet. The badge is granted after checking an ID and proof of office. It certifies identity, not the accuracy of what is posted.", "Officials commit to answering themselves or through their declared team, and to not deleting an official answer to a public question."] },
    { h: "4. Public questions, promises and office hours", p: ["An interpellation is a precise public question to an official. A tracked promise must rely on a source: a speech, a manifesto, a press article. Updates to a promise cite their source too."] },
    { h: "5. Context and fact-checking", p: ["Moderators and verified media can add a label to a post: context, disputed, false, satire, official communication. A label does not remove the post, it informs the reader."] },
    { h: "6. Reports and sanctions", p: ["Every post, profile and message can be reported. A team member reviews the report. Depending on severity: the post is hidden, the account is suspended for seven days, or the account is banned. The person concerned is told by notification."] },
    { h: "7. Election periods", p: ["During campaigns and on polling day, moderation is reinforced. The rules of the Independent Electoral Commission and Ivorian law apply to content published here as anywhere else."] },
    { h: "8. A protected platform", p: ["POLITIQUE protects your conversations and your data with world-class encryption and security measures. The details are in the privacy policy.", "Your account opens with a one-time code, or with Google or Apple. Never share that code: the POLITIQUE team will never ask you for it."] },
  ],
};

const privacyFr: Doc = {
  title: "Politique de confidentialité",
  updated: "Version du 25 décembre 2026",
  intro: "Cette page explique quelles données POLITIQUE collecte, à quoi elles servent et qui peut les voir. Le point le plus important : votre lieu de vote est privé. Vos données sont chiffrées et protégées à chaque étape, avec des mesures de sécurité aux standards mondiaux.",
  sections: [
    {
      h: "1. Votre lieu de vote est privé",
      p: ["À l'inscription, vous indiquez la région, le département et la commune où vous votez, et si vous le souhaitez votre quartier ou village. Cette information sert à deux choses : vous montrer les élus dont le mandat couvre cet endroit, et compter des résultats par commune sans identifier personne."],
      ul: [
        "Elle n'apparaît ni sur votre profil, ni dans vos publications, ni dans les résultats de recherche.",
        "Aucun autre utilisateur ne peut la consulter, y compris les élus et les modérateurs.",
        "Un élu ne voit jamais la liste de ses électeurs. Il voit seulement des totaux arrondis, et seulement au-delà d'un seuil : 50 personnes pour le nombre d'électeurs inscrits sur POLITIQUE, 50 votes par commune pour le baromètre, 20 soutiens pour la part d'électeurs d'une interpellation.",
        "Vous pouvez la modifier à tout moment dans les paramètres.",
      ],
    },
    { h: "2. Ce qui est public", p: ["Votre nom, votre nom d'utilisateur, votre présentation, votre photo, vos publications, vos réponses, vos republications et la liste de vos abonnements sont publics. La commune affichée sur votre profil est facultative et sans lien avec votre lieu de vote."] },
    { h: "3. Ce qui est réservé à vous", p: ["Votre adresse e-mail, votre lieu de vote, vos publications enregistrées, vos votes aux sondages et au baromètre, vos soutiens aux interpellations, vos messages privés (visibles par vous et votre correspondant) et vos notifications."] },
    { h: "4. Vérification des comptes", p: ["Pour obtenir un badge, un élu, une institution ou un média transmet une pièce d'identité et un justificatif de fonction. Ces documents sont stockés dans un espace privé, consultables uniquement par l'équipe de vérification, et ne sont jamais publiés."] },
    { h: "5. Données techniques", p: ["Nous utilisons des cookies strictement nécessaires : votre session, votre langue et votre thème. Nous comptons les vues des publications de façon agrégée. Nous n'utilisons pas de cookies publicitaires et nous ne vendons aucune donnée."] },
    {
      h: "6. Sécurité et chiffrement",
      p: ["POLITIQUE protège vos données à chaque étape, de votre téléphone jusqu'à nos sauvegardes, avec un chiffrement et des contrôles d'accès aux standards mondiaux : ceux sur lesquels s'appuient les plus grandes plateformes."],
      ul: [
        "Chiffrement en transit : toutes les connexions au site et à l'application passent par HTTPS (TLS 1.2 ou 1.3). Rien ne circule en clair, et votre navigateur a pour consigne de n'utiliser que HTTPS pendant deux ans (HSTS).",
        "Chiffrement au repos : la base de données et les fichiers sont chiffrés sur disque en AES-256.",
        "Sauvegardes chiffrées : chaque nuit, une copie complète est chiffrée avant de quitter la base. Seule l'équipe POLITIQUE détient la clé qui permet de la lire.",
        "Aucun mot de passe : vous vous connectez avec un code à usage unique, ou avec Google ou Apple. Il n'y a aucun mot de passe à voler, à deviner ou à réutiliser.",
        "Un contrôle d'accès appliqué par la base de données elle-même : chaque demande est vérifiée ligne par ligne selon votre identité. Votre lieu de vote, vos messages, vos votes et vos documents ne peuvent être lus que par les personnes autorisées, quelle que soit la manière dont la demande arrive.",
        "Messages privés : lisibles uniquement par les membres de la conversation. Les photos et les fichiers échangés sont conservés dans un espace privé et ne s'ouvrent qu'avec des liens temporaires réservés aux participants.",
        "Appels audio et vidéo : chiffrés directement entre les appareils des participants (DTLS-SRTP, la norme WebRTC). Le relais qui les achemine ne transporte que des données chiffrées, et aucun appel n'est enregistré.",
        "Directs : l'image et le son voyagent chiffrés (DTLS-SRTP) entre chaque appareil et le réseau de diffusion. Un direct est public par nature, comme une publication : toute personne peut le regarder et lire ses commentaires. Aucun direct n'est enregistré : l'image et le son disparaissent à la fin, seuls restent la publication et les commentaires.",
        "Photos : les informations cachées (position GPS, modèle du téléphone) sont retirées de vos photos avant leur envoi.",
        "Protection contre les abus et les robots : limites automatiques sur les tentatives de connexion, les publications, les messages et les abonnements, filtre automatique des contenus interdits, et règles de sécurité strictes imposées au navigateur (Content Security Policy, protection contre le détournement de clic).",
        "Application iPhone : connexions exclusivement chiffrées (App Transport Security), et jeton de l'application conservé dans le Trousseau sécurisé d'iOS, protégé par le chiffrement de l'appareil.",
        "Hébergement audité : nos hébergeurs, Supabase et Vercel, sont audités par des tiers indépendants selon la norme SOC 2 Type II. Vercel est en outre certifié ISO 27001.",
        "Accès interne limité : l'équipe travaille avec des statistiques globales. Aucun écran d'administration n'affiche vos conversations, et la modération n'intervient sur un message privé que lorsqu'un participant le signale.",
      ],
    },
    { h: "7. Signaler une faille de sécurité", p: ["Vous pensez avoir trouvé une faille de sécurité ? Écrivez à support@politique-ci.com : chaque signalement est traité en priorité."] },
    { h: "8. Où sont les données", p: ["Les données sont hébergées chez nos prestataires techniques : Supabase pour la base de données et les fichiers, Vercel pour le site, Resend pour les e-mails, PostHog pour les rapports d'erreurs et la mesure d'audience. Ils agissent pour notre compte et selon nos instructions.", "Selon les fonctions que vous utilisez, interviennent aussi : Google ou Apple si vous vous connectez avec leur compte, les services de notification d'Apple et de Google, Cloudflare pour relayer les appels et diffuser les directs, GIPHY pour la recherche de GIF et Anthropic pour les réponses de l'assistant @politique et pour la traduction d'une publication quand vous touchez « Traduire » (seul le texte de la publication est envoyé).", "PostHog reçoit, sous votre identifiant interne (jamais votre nom, e-mail ou téléphone), les pages ouvertes, les erreurs techniques et la version de l'app. Aucun texte saisi, aucun message privé et aucun enregistrement d'écran ne lui est envoyé.", "Vercel, notre hébergeur, compte aussi les visites et mesure la vitesse des pages, sans cookie et sans votre nom ni votre identifiant. Il reçoit la page ouverte, le site d'où vous venez, votre pays et votre ville approximative, le type d'appareil et le navigateur. Le texte de vos recherches et l'identifiant de vos conversations sont retirés avant l'envoi.", "Dans l'app iPhone : les rapports de plantage et de lenteur qu'iOS prépare lui-même (si vous partagez les analyses avec les développeurs) nous sont envoyés sans rien qui vous identifie ; Apple certifie que l'app est authentique (App Attest) sans nous donner d'information sur vous ; si vous acceptez de le partager, iOS nous dit seulement si vous avez 18 ans ou plus, jamais votre date de naissance ; le résumé des réponses et, quand les langues sont installées sur l'iPhone, la traduction sont faits sur votre téléphone par Apple, sans rien envoyer. La météo des communes peut venir d'Apple Weather (seule la position de la commune est envoyée, jamais la vôtre)."] },
    { h: "9. Vos droits", p: ["Conformément à la loi ivoirienne n° 2013-450 du 19 juin 2013 relative à la protection des données à caractère personnel, vous pouvez accéder à vos données, les corriger, vous opposer à leur traitement et les faire supprimer. La suppression du compte, depuis les paramètres, efface définitivement vos publications, vos messages et vos données privées. Votre identifiant de connexion est supprimé avec le compte, sauf s'il sert aussi à un autre service : il est alors supprimé sur simple demande. L'autorité de contrôle est l'ARTCI."] },
    { h: "10. Mineurs", p: ["POLITIQUE s'adresse aux personnes en âge de voter. Les comptes de personnes de moins de 18 ans ne sont pas autorisés."] },
    { h: "11. Changements", p: ["Si cette politique change sur un point important, en particulier la confidentialité du lieu de vote, vous serez prévenu avant l'entrée en vigueur et vous pourrez refuser."] },
  ],
};

const privacyEn: Doc = {
  title: "Privacy policy",
  updated: "Version of 25 December 2026",
  intro: "This page explains what data POLITIQUE collects, what it is used for and who can see it. The most important point: your voting place is private. Your data is encrypted and protected at every step, with world-class security measures.",
  sections: [
    {
      h: "1. Your voting place is private",
      p: ["At sign-up you give the region, department and commune where you vote, and optionally your neighbourhood or village. This is used for two things: showing you the officials whose mandate covers that place, and counting results per commune without identifying anyone."],
      ul: [
        "It never appears on your profile, in your posts or in search results.",
        "No other user can look it up, including officials and moderators.",
        "An official never sees the list of their voters. They only see rounded totals, and only above a threshold: 50 people for the number of voters registered on POLITIQUE, 50 votes per commune for the barometer, 20 supporters for the share of constituents on a public question.",
        "You can change it at any time in Settings.",
      ],
    },
    { h: "2. What is public", p: ["Your display name, handle, bio, photo, posts, replies, reposts and the list of accounts you follow are public. The commune shown on your profile is optional and unrelated to your voting place."] },
    { h: "3. What only you can see", p: ["Your email address, your voting place, your bookmarks, your poll and barometer votes, the public questions you support, your direct messages (visible to you and the other person) and your notifications."] },
    { h: "4. Account verification", p: ["To get a badge, an official, institution or media outlet sends an ID and proof of office. These documents are stored in a private space, viewable only by the verification team, and are never published."] },
    { h: "5. Technical data", p: ["We use strictly necessary cookies: your session, your language and your theme. We count post views in aggregate. We do not use advertising cookies and we do not sell data."] },
    {
      h: "6. Security and encryption",
      p: ["POLITIQUE protects your data at every step, from your phone to our backups, with world-class encryption and access controls: the standards the leading platforms rely on."],
      ul: [
        "Encrypted in transit: every connection to the site and the app uses HTTPS (TLS 1.2 or 1.3). Nothing travels unencrypted, and your browser is instructed to use HTTPS only for two years (HSTS).",
        "Encrypted at rest: the database and the files are encrypted on disk with AES-256.",
        "Encrypted backups: every night a full copy is encrypted before it leaves the database. Only the POLITIQUE team holds the key that can read it.",
        "No passwords: you sign in with a one-time code, or with Google or Apple. There is no password to steal, guess or reuse.",
        "Access control enforced by the database itself: every request is checked row by row against who you are. Your voting place, your messages, your votes and your documents can only be read by the people entitled to, however the request arrives.",
        "Direct messages: readable only by the members of the conversation. The photos and files you exchange are kept in a private space and open only through temporary links reserved for the participants.",
        "Voice and video calls: encrypted directly between the participants' devices (DTLS-SRTP, the WebRTC standard). The relay that carries them only ever handles encrypted data, and no call is recorded.",
        "Lives: picture and sound travel encrypted (DTLS-SRTP) between each device and the broadcast network. A live is public by nature, like a post: anyone can watch it and read its comments. No live is recorded: picture and sound are gone when it ends, only the post and the comments remain.",
        "Photos: hidden information (GPS position, phone model) is removed from your photos before they are sent.",
        "Protection against abuse and bots: automatic limits on sign-in attempts, posts, messages and follows, automatic filtering of prohibited content, and strict security rules enforced in the browser (Content Security Policy, clickjacking protection).",
        "iPhone app: encrypted connections only (App Transport Security), and the app's token kept in the secure iOS Keychain, protected by the device's own encryption.",
        "Audited hosting: our hosts, Supabase and Vercel, are audited by independent third parties under the SOC 2 Type II standard. Vercel is also ISO 27001 certified.",
        "Limited internal access: the team works with overall statistics. No administration screen displays your conversations, and moderation only looks at a direct message when a participant reports it.",
      ],
    },
    { h: "7. Reporting a security issue", p: ["Think you have found a security issue? Write to support@politique-ci.com: every report is handled as a priority."] },
    { h: "8. Where the data lives", p: ["Data is hosted by our technical providers: Supabase for the database and files, Vercel for the site, Resend for email, PostHog for error reports and audience measurement. They act on our behalf and under our instructions.", "Depending on the features you use, these also take part: Google or Apple if you sign in with their account, Apple's and Google's notification services, Cloudflare to relay calls and carry lives, GIPHY for GIF search and Anthropic for the answers of the @politique assistant and for translating a post when you tap \"Translate\" (only the post's text is sent).", "PostHog receives, under your internal identifier (never your name, email or phone), the pages you open, technical errors and the app version. No typed text, no private message and no screen recording is sent to it.", "Vercel, our host, also counts visits and measures how fast pages load, without a cookie and without your name or identifier. It receives the page opened, the site you came from, your country and approximate city, the type of device and the browser. The text of your searches and the identifiers of your conversations are removed before sending.", "In the iPhone app: the crash and slowness reports iOS prepares itself (if you share analytics with developers) are sent to us with nothing that identifies you; Apple certifies that the app is genuine (App Attest) without giving us any information about you; if you agree to share it, iOS only tells us whether you are 18 or over, never your date of birth; reply summaries and, when the languages are installed on the iPhone, translations are made on your phone by Apple, without sending anything. Commune weather may come from Apple Weather (only the commune's position is sent, never yours)."] },
    { h: "9. Your rights", p: ["Under Ivorian law no. 2013-450 of 19 June 2013 on the protection of personal data, you can access your data, correct it, object to its processing and have it deleted. Deleting your account, from Settings, permanently erases your posts, messages and private data. Your login is deleted with the account, unless it is also used by another service, in which case it is deleted on request. The supervisory authority is ARTCI."] },
    { h: "10. Minors", p: ["POLITIQUE is for people of voting age. Accounts for people under 18 are not allowed."] },
    { h: "11. Changes", p: ["If this policy changes on an important point, in particular the privacy of the voting place, you will be told before it takes effect and you will be able to refuse."] },
  ],
};

export const rulesDoc: Record<"fr" | "en", Doc> = { fr: rulesFr, en: rulesEn };
export const privacyDoc: Record<"fr" | "en", Doc> = { fr: privacyFr, en: privacyEn };
