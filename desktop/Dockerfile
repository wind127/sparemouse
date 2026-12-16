FROM debian:trixie-slim@sha256:8aa5a7bf5a1955bddbe7d74fcdd0b91ab30e74362a8b73af672b0481b35b44a0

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

# Runtime files
WORKDIR /opt/sparemouse
COPY worker.py ./
RUN install -d -o 10001 -g 10001 -m 0700 templates
USER 10001:10001
RUN /usr/bin/python3 -I -B /opt/sparemouse/worker.py --build-template
ENTRYPOINT ["/usr/bin/python3", "-I", "-B", "-u", "/opt/sparemouse/worker.py"]
