FROM debian:trixie-slim

RUN apt-get update \
 && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends \
      adwaita-icon-theme dbus-bin dbus-daemon fonts-dejavu-core fonts-wqy-microhei \
      galculator gnumeric mousepad openbox passwd python3 python3-pil python3-xlib \
      wmctrl xclip xdotool xvfb \
 && rm -rf /var/lib/apt/lists/* \
 && groupadd --gid 10001 sparemouse \
 && useradd --uid 10001 --gid 10001 --home-dir /tmp/home --no-create-home \
      --shell /usr/sbin/nologin sparemouse

ENV DISPLAY=:99 HOME=/tmp/home XDG_RUNTIME_DIR=/tmp/runtime LANG=C.UTF-8 \
    GSETTINGS_BACKEND=memory GDK_BACKEND=x11 GIO_USE_VFS=local NO_AT_BRIDGE=1 \
    DBUS_SESSION_BUS_ADDRESS=unix:path=/tmp/runtime/bus

WORKDIR /opt/sparemouse
COPY worker.py ./
USER 10001:10001
ENTRYPOINT ["/usr/bin/python3", "-I", "-B", "-u", "/opt/sparemouse/worker.py"]
