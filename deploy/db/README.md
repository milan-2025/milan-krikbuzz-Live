# MongoDB on server-2

Setting up the database server, its backups, and restoring one. The reasons behind these choices are
in `docs/architecture.md` §11.3. Commands run on server-2 as root unless a step says otherwise.

`10.10.0.2` is server-2's WireGuard address. With a provider's private network, use that address
instead in `mongod.conf`, for `RS_HOST` in step 5, and in the app's `MONGODB_URI`.

## 1. Set up MongoDB

Use **Ubuntu 24.04**. MongoDB 8 can crash on the newer Linux kernel of Ubuntu 26.04.

1. **Private link first.** Set up WireGuard with `../wireguard/`, and check `ping 10.10.0.1`.
2. **Data disk.** Skip this if the server has only one disk, as at Hostinger. Otherwise format the separate volume as XFS and mount it. Replace `/dev/DISK` with the right
   disk from `lsblk`; formatting erases it.
   ```
   mkfs.xfs /dev/DISK
   echo "UUID=$(blkid -s UUID -o value /dev/DISK) /var/lib/mongodb xfs defaults,noatime 0 2" >> /etc/fstab
   mkdir -p /var/lib/mongodb && mount /var/lib/mongodb
   ```
3. **Install** MongoDB 8.0 from MongoDB's own apt repository:
   <https://www.mongodb.com/docs/v8.0/tutorial/install-mongodb-on-ubuntu/>. Don't start it yet.
4. **Settings.** Copy this folder to the server, then from inside it:
   ```
   install -m 644 mongod.conf /etc/mongod.conf
   install -D -m 644 mongod-override.conf /etc/systemd/system/mongod.service.d/krikbuzz.conf
   install -m 644 enable-transparent-huge-pages.service /etc/systemd/system/
   install -m 644 90-mongodb.conf /etc/sysctl.d/
   install -m 644 logrotate-mongod /etc/logrotate.d/mongod
   mkdir -p /etc/mongodb && openssl rand -base64 700 > /etc/mongodb/keyfile
   chown -R mongodb:mongodb /etc/mongodb /var/lib/mongodb && chmod 400 /etc/mongodb/keyfile
   sysctl --system && systemctl daemon-reload
   systemctl enable --now enable-transparent-huge-pages mongod
   ```
5. **Users.** Make three passwords with `openssl rand -hex 24` and keep them in your password
   manager. The space before the command keeps it out of the shell history.
   ```
    ADMIN_PASSWORD=… APP_PASSWORD=… BACKUP_PASSWORD=… mongosh --quiet \
      "mongodb://127.0.0.1:27017/admin?directConnection=true" create-users.js
   ```
6. **Firewall.** Port 27017 only from server-1's private address, SSH only from the team. Then check
   from your own PC that `nc -zv SERVER_2_PUBLIC_IP 27017` does **not** connect.

## 2. Set up the backups

1. On your own PC, not on a server, run `age-keygen "-pq=false" -o krikbuzz-backup.key` (leave
   out `-pq=false` if your version doesn't know it; Ubuntu 24.04 can't use the new long keys). Keep that file in your
   password manager. **Without it no backup can be opened.** The `age1…` line is the public key.
2. On server-2:
   ```
   apt install age rclone curl
   install -d -m 755 /opt/krikbuzz/scripts
   install -m 755 ../../scripts/{backup-mongo,notify}.sh /opt/krikbuzz/scripts/
   install -D -m 600 backup.env.example /etc/krikbuzz/backup.env    # then fill it in
   install -m 644 krikbuzz-*.service krikbuzz-*.timer /etc/systemd/system/
   systemctl daemon-reload
   systemctl enable --now krikbuzz-backup.timer krikbuzz-backup-check.timer
   ```
3. Try it: `systemctl start krikbuzz-backup && journalctl -u krikbuzz-backup -n 20`.
4. Try the alert: `systemctl start krikbuzz-alert@test`. The message must reach the team.

A backup runs every night at 02:00 India time. The newest 14 daily and 8 weekly ones are kept. The
team gets a message when a backup fails, or when the newest one is more than 26 hours old.

## 3. Restore

### Monthly test

A backup that has never been restored doesn't count. On your own PC (Linux or WSL, with `age`,
`rclone`, Docker and the MongoDB tools):

```
docker run -d --name restore-test -p 127.0.0.1:27500:27017 mongo:8.0 --replSet rs0
docker exec restore-test mongosh --quiet --eval 'rs.initiate()'

set -a; . ./backup.env; set +a      # the BACKUP_REMOTE and RCLONE_CONFIG_* lines are enough
export AGE_IDENTITY_FILE=krikbuzz-backup.key
scripts/restore-mongo.sh latest "mongodb://127.0.0.1:27500/?directConnection=true"
```

Compare the number of users and scores with the live site, start the app on this copy, and run the
contract tests against it. Then `docker rm -f restore-test`, because it holds real fans' data.

### After losing server-2

1. Set up a new server with part 1. Use the **same three passwords** in step 5: the backup
   brings the old users, with their passwords, back with it.
2. Restore the newest backup, signed in as `admin`:
   ```
   scripts/restore-mongo.sh latest \
     "mongodb://admin:PASSWORD@127.0.0.1:27017/?directConnection=true&authSource=admin" --drop
   ```
3. If the address changed, update `MONGODB_URI` in `/opt/krikbuzz/.env` on server-1. Then restart the
   copies one by one: `./scripts/deploy.sh "$(cat DEPLOYED_TAG)" --force`.
4. Delete `krikbuzz-backup.key` from the server if you copied it there, and run part 2.

Everything since the last backup (at most one day) is lost.
