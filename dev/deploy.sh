#!/bin/sh
# Copy the app into the local AIO Nextcloud container and enable it.
set -eu
cd "$(dirname "$0")/.."
C=nextcloud-aio-nextcloud
D=/var/www/html/custom_apps/puteroffice
sh dev/stamp-shim.sh
docker exec -u root "$C" sh -c "rm -rf $D && mkdir -p $D"
COPYFILE_DISABLE=1 tar --no-xattrs -c appinfo lib js editors | docker exec -i -u root "$C" sh -c "tar -x -C $D && chown -R www-data:www-data $D"
docker exec -u www-data "$C" php occ app:enable puteroffice
docker exec -u www-data "$C" php occ upgrade --no-interaction | head -1  # applies a version bump: new cache-busters
