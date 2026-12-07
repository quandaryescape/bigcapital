FROM alpine:3.20
RUN apk add --no-cache curl jq
COPY --chmod=0755 init.sh /usr/local/bin/garage-init
CMD ["garage-init"]
