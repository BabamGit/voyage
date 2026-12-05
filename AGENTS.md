# Voyage

Après chaque demande qui modifie ce projet, écris un bordereau `mises-a-jour/AAAA-MM-JJ-sujet.md`. S’il existe déjà un bordereau du jour pour un lot encore non mis en ligne, complète-le au lieu d’en ouvrir un autre.

Ce fichier sert à grokbot pour la mise en ligne. Il indique ce qui change pour l’utilisateur, les fichiers, les variables d’environnement nouvelles, les tests déjà lancés, et que le code est encore local tant qu’il n’est pas sur `origin/main`. La mise en ligne suit `docs/BRANCHES-ET-DEPLOIEMENT.md`.

Ne commit pas, ne pousse pas et ne déploie pas tant que l’utilisateur ne le demande pas.

## Quand je dis « mets à jour l'appli »
Fais ces étapes dans l'ordre, dans PowerShell, à la racine du projet. Si une étape échoue, arrête-toi et montre-moi l'erreur sans rien modifier.
1. Si JAVA_HOME n'est pas défini, mets-le sur le JDK 21 dans C:\Program Files\Eclipse Adoptium\ (le dossier jdk-21...). N'utilise jamais le jbr d'Android Studio (Java 25, trop récent pour Gradle).
2. Si ANDROID_HOME n'est pas défini, mets-le sur C:\Users\User\AppData\Local\Android\Sdk.
3. npm install
4. npm test
5. npm run build:native
6. npx cap sync android
7. Dans le dossier android : .\gradlew.bat assembleDebug
8. Donne-moi le chemin complet de l'APK (android\app\build\outputs\apk\debug\app-debug.apk), sa taille et l'heure de création.
Ne fais ni commit, ni push, ni déploiement.
