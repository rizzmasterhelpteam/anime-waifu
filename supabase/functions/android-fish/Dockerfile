FROM denoland/deno:2.5.6
WORKDIR /app
COPY lab.ts railway.ts relay.ts protocol.ts ./
RUN deno cache railway.ts
USER deno
EXPOSE 8080
CMD ["run", "--cached-only", "--allow-env", "--allow-net", "railway.ts"]
