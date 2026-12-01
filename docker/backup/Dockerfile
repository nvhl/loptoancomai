FROM postgres:16-alpine

RUN apk add --no-cache aws-cli bash tzdata gzip coreutils

ENV TZ=Asia/Ho_Chi_Minh

COPY backup.sh /usr/local/bin/backup.sh
COPY restore.sh /usr/local/bin/restore.sh
RUN chmod +x /usr/local/bin/backup.sh /usr/local/bin/restore.sh

# Run nightly at 03:00 Asia/Ho_Chi_Minh (server local time via TZ)
RUN echo "0 3 * * * /usr/local/bin/backup.sh >> /proc/1/fd/1 2>> /proc/1/fd/2" > /etc/crontabs/root

CMD ["crond", "-f", "-l", "2"]
