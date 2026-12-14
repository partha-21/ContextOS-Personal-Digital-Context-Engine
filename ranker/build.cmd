@echo off
if not exist out mkdir out
javac --release 25 -d out src\ctx\*.java
