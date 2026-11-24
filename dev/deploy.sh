#!/bin/sh
# Copy the app into the local AIO Nextcloud container and enable it.
set -eu
cd "$(dirname "$0")/.."
C=nextcloud-aio-nextcloud
D=/var/www/html/custom_apps/puteroffice
sh dev/stamp-shim.sh
docker exec -u root "$C" sh -c "rm -rf $D && mkdir -p $D"
COPYFILE_DISABLE=1 tar --no-xattrs -c appinfo lib js editors blank templates | docker exec -i -u root "$C" sh -c "tar -x -C $D && chown -R www-data:www-data $D"
# PHP's opcache rechecks files only every 60 s: reload PHP-FPM so changed PHP code runs at once.
docker exec -u root "$C" sh -c 'kill -USR2 $(pgrep -o php-fpm)'
docker exec -u www-data "$C" php occ app:enable puteroffice
# Applies a version bump (new cache-busters). Never pipe it into head: a closed pipe kills the upgrade
# halfway and leaves Nextcloud in maintenance mode.
docker exec -u www-data "$C" php occ upgrade --no-interaction > /dev/null
docker exec -u www-data "$C" php occ status --output=json | grep -q '"maintenance":false' || { echo "Nextcloud is in maintenance mode" >&2; exit 1; }
