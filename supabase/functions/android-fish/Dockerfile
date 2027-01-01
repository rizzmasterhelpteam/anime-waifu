FROM denoland/deno:2.5.6
WORKDIR /app
COPY acting.ts live3.ts dialogue.ts lab.ts railway.ts relay.ts protocol.ts ./
RUN deno cache railway.ts
USER deno
EXPOSE 8080
CMD ["run", "--cached-only", "--allow-env", "--allow-net", "railway.ts"]
