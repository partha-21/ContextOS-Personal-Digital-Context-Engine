FROM eclipse-temurin:25-jdk AS build
WORKDIR /src
COPY src ./src
RUN javac --release 25 -d /out src/ctx/*.java

FROM eclipse-temurin:25-jre
COPY --from=build /out /app
ENV RANKER_HOST=0.0.0.0
EXPOSE 8090
USER 10001
CMD ["java", "-cp", "/app", "ctx.Main"]
