FROM mariadb:10.11
RUN apt-get update \
  && apt-get install -y --no-install-recommends rclone openssl ca-certificates \
  && rm -rf /var/lib/apt/lists/*
COPY --chmod=0755 backup.sh /usr/local/bin/bigcapital-backup
ENTRYPOINT ["bigcapital-backup"]
CMD ["schedule"]
