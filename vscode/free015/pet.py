"""Kattnip 017. Local, non-focusing Wayland pet for one extension host.

Only the parent pipe can enable painting. We consume the narrow subset of
the native-endian Wayland wire protocol documented in wayland.xml, the
installed Hyprland lock notifier and wlr-layer-shell-unstable-v1. No shell,
configuration, desktop permissions, keyboard or screen capture are used.
"""
import array
import fcntl
import json
import math
import mmap
import os
from pathlib import Path
import re
import select
import socket
import stat
import struct
import subprocess
import sys
from time import monotonic
import cairo

PAD = 25
VERSION = 15
NAMESPACE = 'kattnip-pet-015'


def require(ok):
    if not ok:
        raise ValueError("companion unavailable")


def uint(*values):
    return struct.pack('=' + 'I' * len(values), *(n & 0xffffffff for n in values))


def string(value):
    data = value.encode() + b'\0'
    return uint(len(data)) + data + bytes((-len(data)) % 4)


def output(event):
    print(event, flush=True)


def unix(path):
    peer = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
    peer.settimeout(.35)
    peer.connect(str(path))
    credentials = peer.getsockopt(socket.SOL_SOCKET, socket.SO_PEERCRED, 12)
    require(struct.unpack('3i', credentials)[1] == os.getuid())
    return peer


class Wire:
    """Send small requests and dispatch ordered events without polling a toolkit."""
    def __init__(self, runtime):
        self.socket = unix(runtime / os.environ['WAYLAND_DISPLAY'])
        self.handlers, self.available, self.pending = {}, [], b''
        self.next_id = 2
        self.interfaces, self.outputs = {}, {}
        registry = self.new(self.global_event)
        self.send(1, 1, uint(registry))
        self.flush()
        for interface, v in (('wl_compositor', 4), ('wl_shm', 1), ('wl_seat', 5),
                             ('zwlr_layer_shell_v1', 4), ('hyprland_lock_notifier_v1', 1),
                             ('wp_cursor_shape_manager_v1', 1), ('wl_output', 4)):
            for name, version in self.interfaces.get(interface, ()):
                require(version >= v)
                proxy = self.new()
                self.send(registry, 0, uint(name) + string(interface) + uint(v, proxy))
                if interface == 'wl_output':
                    self.handlers[proxy] = lambda op, arg, p=proxy: self.output_event(p, op, arg)
                else:
                    setattr(self, interface, proxy)
                    break
        self.locked = False  # a locked seat emits its initial event before sync
        self.send(self.hyprland_lock_notifier_v1, 1, uint(self.new(self.lock)))
        self.pointer = self.new()
        self.send(self.wl_seat, 0, uint(self.pointer))
        self.cursor = self.new()
        self.send(self.wp_cursor_shape_manager_v1, 1, uint(self.cursor, self.pointer))
        self.flush()
        require(self.outputs)
        self.started = True

    def send(self, oid, op, args=b'', fd=None):
        data = uint(oid, ((len(args) + 8) << 16) | op) + args
        if fd is None:
            self.socket.sendall(data)
        else:
            rights = (socket.SOL_SOCKET, socket.SCM_RIGHTS, array.array('i', [fd]))
            require(self.socket.sendmsg([data], [rights]) == len(data))

    def new(self, handler=None):
        if self.available:
            oid = self.available.pop()
        else:
            oid = self.next_id
            self.next_id += 1
        self.handlers[oid] = handler
        return oid

    def flush(self):
        done = []
        self.send(1, 0, uint(self.new(lambda *_: done.append(True))))
        while not done:
            self.dispatch()

    def dispatch(self):
        data = self.socket.recv(65536)
        require(bool(data))
        self.pending += data
        while len(self.pending) >= 8:
            oid, header = struct.unpack_from('II', self.pending)
            size, op = header >> 16, header & 65535
            require(size >= 8 and size % 4 == 0)
            if len(self.pending) < size:
                return
            args = self.pending[8:size]
            self.pending = self.pending[size:]
            if oid == 1:
                require(op == 1)  # wl_display.delete_id
                freed, = struct.unpack('I', args)
                self.handlers.pop(freed, None)
                self.available.append(freed)
            elif self.handlers.get(oid):
                self.handlers[oid](op, args)

    def global_event(self, op, data):
        if op == 0:
            name, n = struct.unpack_from('II', data)
            interface = data[8:8+n-1].decode()
            version, = struct.unpack('I', data[-4:])
            if interface == 'wl_output':
                require(not getattr(self, 'started', False))
            self.interfaces.setdefault(interface, []).append((name, version))
        elif op == 1:
            name, = struct.unpack('I', data)
            for interface in ('wl_output', 'wl_seat', 'hyprland_lock_notifier_v1'):
                require(not any(n == name for n, _ in self.interfaces[interface]))

    def output_event(self, proxy, op, data):
        if op == 4:  # wl_output.name
            size, = struct.unpack_from('I', data)
            self.outputs[data[4:4+size-1].decode()] = proxy

    def lock(self, op, _):
        self.locked = op != 1
        if hasattr(self, 'invalidate'):
            self.invalidate()


def tint(t, opacity=1):
    return (*(x * (1 + t) if t < 0 else x + t * (1-x)
              for x in (1, 104/255, 29/255)), opacity)


def light(c, x, y, rx, ry, stops):
    c.save()
    c.translate(x, y)
    c.scale(rx, ry)
    g = cairo.RadialGradient(0, 0, 0, 0, 0, 1)
    for at, t, alpha in stops:
        g.add_color_stop_rgba(at, *tint(t, alpha))
    c.set_source(g)
    c.rectangle(-1, -1, 2, 2)
    c.fill()
    c.restore()


class Spring:
    """Closed-form damped oscillator. All rates are in seconds."""
    def __init__(self, rate, damping):
        self.rate, self.damping = rate, damping
        self.w = math.sqrt(rate**2 - damping**2)
        self.x = self.v = 0

    def step(self, target, dt, still):
        d = self.x - target
        if still or (abs(d) < .0005 and abs(self.v) < .005):
            self.x, self.v = target, 0
        else:
            a = math.exp(-self.damping * dt)
            b = math.sin(self.w * dt) / self.w
            k = math.cos(self.w * dt)
            self.x = target + a * (d*k + (self.v + self.damping*d)*b)
            self.v = a * (self.v*k - (self.rate**2*d + self.damping*self.v)*b)
        return max(-1.1, min(1.1, self.x))


class Jelly:
    def __init__(self):
        self.crest, self.foot, self.rise = Spring(23, 15), Spring(14, 12), Spring(22, 16)
        self.eye = (0, 0)
        self.last = None

    def step(self, now, point, gaze, dragged, still):
        dt = max(0, min(.06, now - self.last[0])) if self.last else 1/60
        vx = vy = 0
        if dragged and not still and self.last and dt:
            vx, vy = (max(-1, min(1, (x-y)/max(1, 48*8*dt)))
                      for x, y in zip(point, self.last[1]))
        self.last = now, point
        target = tuple(max(-1, min(1, g + .65*v)) for g, v in zip(gaze, (vx, vy)))
        self.eye = tuple(t if still or abs(t-x) < .0005 else t + (x-t)*math.exp(-32*dt)
                         for x, t in zip(self.eye, target))
        top = self.crest.step(max(-1, min(1, gaze[0]+vx)), dt, still)
        base = self.foot.step(top, dt, still)
        tilt = self.rise.step(max(-1, min(1, gaze[1]+vy)), dt, still)
        return self.eye, (9*top, 1.65*base, tilt)


REST = (0, 0, 0)


def form(c, x, y, press, body):
    """One 014 path for both the visible shape and the compositor input region."""
    lean, base, tilt = body
    pinch = abs(lean)*.17
    stretch = 1 - .06*tilt
    c.translate(x, y)
    c.scale(.48, .48)
    c.translate(0, 40)
    c.scale(min(1.067, (1+.075*press)/stretch), max(.75, min(1.077, stretch*(1-.25*press))))
    c.translate(-50, -90)
    c.move_to(5+base, 70)
    c.curve_to(6+base+lean*.17, 54, 24+lean*.93+pinch, 12, 60+lean, 8)
    c.curve_to(78+lean, 6, 75+lean*.8-pinch, 23, 84+lean*.38, 39)
    c.curve_to(98+base+lean*.13, 63, 101+base, 84, 72+base, 89)
    c.curve_to(45+base, 94, 4+base, 94, 5+base, 70)
    c.close_path()


def runs(press, body):
    # A8 is a 50 x 50 scratch mask. Exclude the translucent floor shadow.
    mask = cairo.ImageSurface(cairo.FORMAT_A8, 2*PAD, 2*PAD)
    c = cairo.Context(mask)
    form(c, PAD, PAD, press, body)
    c.fill()
    mask.flush()
    pixels = mask.get_data()
    for row in range(2*PAD):
        i = row * mask.get_stride()
        start = None
        for col in range(2*PAD + 1):
            if col < 2*PAD and pixels[i+col] >= 128:
                if start is None:
                    start = col
            elif start is not None:
                yield start-PAD, row-PAD, col-start
                start = None


def quad(c, x1, y1, x2, y2):
    x, y = c.get_current_point()
    c.curve_to((x+2*x1)/3, (y+2*y1)/3, (x2+2*x1)/3, (y2+2*y1)/3, x2, y2)


def paint(c, x, y, press, blink, gaze, body=REST, read=0):
    """Same 48 logical px frame, 014 layers and animated control points as pet.js."""
    turn, pitch = gaze
    lean, base, _ = body
    c.save()
    light(c, x-.48, y+19.2, 23.04, 3.84, [(0, -.18, .58), (.7, -.42, .34), (1, -.5, 0)])
    form(c, x, y, press, body)
    c.save()
    c.clip()
    glass = cairo.LinearGradient(48, 9, 52, 92)
    for at, t in [(0, .56), (.13, .23), (.37, 0), (.57, -.12),
                  (.75, -.49), (.87, -.18), (1, .62)]:
        glass.add_color_stop_rgba(at, *tint(t))
    c.set_source(glass)
    c.paint()
    light(c, 56+turn*6, 61+pitch*4, 46, 29, [(0, -.65, .94), (.6, -.56, .76), (1, -.56, 0)])
    light(c, 62+base-turn*10, 85, 53, 14, [(0, .93, 1), (.28, .58, .97), (.64, .12, .76), (1, .05, 0)])
    light(c, 84+lean*.38, 45, 12, 34, [(0, .64, .72), (.38, .48, .42), (1, .05, 0)])
    c.set_line_cap(cairo.LINE_CAP_ROUND)
    c.save()
    c.translate(19+base+lean*.21-turn*2+read*6, 59+pitch*2)
    c.transform(cairo.Matrix(1+read*.09, .1, -.3, 1, 0, 0))
    c.set_source_rgba(*tint(.82, .74+.2*read))
    c.set_line_width(1.85)
    c.set_line_join(cairo.LINE_JOIN_ROUND)
    c.move_to(-4, -3)
    c.curve_to(-4, -10, 3, -10, 3, -4)
    c.curve_to(3, 3, -4, 4, -4, -3)
    c.move_to(5, -14)
    c.line_to(8, -16)
    c.line_to(8, -8)
    c.move_to(1, 7)
    c.line_to(4, 5)
    quad(c, 4, 10, 6, 14)
    c.move_to(2, 14)
    c.line_to(9, 14)
    c.stroke()
    c.restore()
    light(c, 50+lean, 15, 31, 21, [(0, .86, .92), (.44, .62, .48), (1, .6, 0)])
    c.set_source_rgba(*tint(.97, .98))
    c.set_line_width(4)
    c.move_to(29+lean*.65, 35)
    quad(c, 42+lean, 19, 59+lean, 17)
    c.stroke()
    c.set_source_rgba(*tint(.89, .8))
    c.set_line_width(2)
    c.move_to(84+lean*.32, 50)
    quad(c, 91+base, 66, 86+base, 72)
    c.move_to(29+base, 85)
    quad(c, 47+base, 92, 69+base, 86)
    c.stroke()
    c.restore()
    c.set_source_rgb(1, 252/255, 242/255)
    c.set_line_cap(cairo.LINE_CAP_ROUND)
    for side in (-1, 1):
        c.save()
        c.translate(55+5*turn+lean*.28+base*.65+side*(10.6-.9*abs(turn)),
                    53+pitch*10+read*3+side*(1.5-turn*2+pitch))
        c.rotate(.035+pitch*.14+side*.028)
        width = 12.5-side*(.85+1.5*turn)
        height = (24-side*(1.6+2.2*pitch+1.2*turn))*(1-blink)+3.8*blink
        if height <= 4.7:
            c.set_line_width(height)
            c.move_to(-width*.43, 1)
            quad(c, 0, 1-7*blink, width*.43, 1)
            c.stroke()
        else:
            r = min(height, width)*.46
            c.set_line_width(2*r)
            c.rectangle(-width/2+r, -height/2+r, width-2*r, height-2*r)
            c.set_line_join(cairo.LINE_JOIN_ROUND)
            c.stroke_preserve()
            c.fill()
        c.restore()
    c.restore()


class OutputPet:
    """One transparent layer where Code spans this output. Never requests focus."""
    def __init__(self, wire, name):
        self.wire = w = wire
        self.buffers = []
        self.configured = False
        self.surface = w.new()
        self.layer = w.new(self.configure)
        w.send(w.wl_compositor, 0, uint(self.surface))
        w.send(w.zwlr_layer_shell_v1, 0,
               uint(self.layer, self.surface, w.outputs[name], 3) + string(NAMESPACE))
        w.send(self.layer, 0, uint(0, 0))
        w.send(self.layer, 1, uint(15))  # all edges
        w.send(self.layer, 2, uint(-1))  # ignore other exclusive zones, reserve none
        w.send(self.layer, 4, uint(0))  # keyboard interactivity none
        self.mask()
        w.send(self.surface, 6)

    def mask(self, x=0, y=0, press=0, active=False, body=REST):
        w = self.wire
        region = w.new()
        w.send(w.wl_compositor, 1, uint(region))
        if active:
            for col, row, width in runs(press, body):
                w.send(region, 1, uint(x+col, y+row, width, 1))
        w.send(self.surface, 5, uint(region))
        w.send(region, 0)

    def configure(self, op, args):
        require(op == 0)
        serial, width, height = struct.unpack("III", args)
        require(width and height and width * height <= 17500000)
        w = self.wire
        w.send(self.layer, 6, uint(serial))
        if self.configured and (width, height) != self.size:
            w.invalidate()
            return
        self.size = width, height
        self.configured = True
        self.last = None
        self.pending = True

    def allocate(self):
        w = self.wire
        width, height = self.size
        length = width * height * 4
        fd = os.memfd_create('kattnip-pet', flags=os.MFD_CLOEXEC)
        try:
            os.ftruncate(fd, length)
            pool = w.new()
            w.send(w.wl_shm, 0, uint(pool, length), fd)
            pixels = mmap.mmap(fd, length)
        finally:
            os.close(fd)
        buffer = w.new(self.release)
        w.send(pool, 0, uint(buffer, 0, width, height, 4 * width, 0))
        w.send(pool, 1)
        slot = dict(buffer=buffer, pixels=pixels, last=None, busy=False)
        w.handlers[buffer] = lambda *_: self.release(slot)
        self.buffers.append(slot)
        return slot

    def release(self, slot):
        slot['busy'] = False

    def render(self, x, y, press, blink, gaze, body, read):
        if not self.configured:
            return
        visible = -PAD <= x < self.size[0]+PAD and -PAD <= y < self.size[1]+PAD
        frame = (x,y,press,blink,gaze,body,read) if visible else ()
        if frame == self.last:
            return
        slot = next((b for b in self.buffers if not b['busy']), None)
        if not slot:
            if len(self.buffers) == 2:
                return
            slot = self.allocate()
        w = self.wire
        surface = cairo.ImageSurface.create_for_data(slot['pixels'], cairo.FORMAT_ARGB32, *self.size)
        c = cairo.Context(surface)
        if slot['last']:
            u, v = slot['last'][:2]
            c.set_operator(cairo.OPERATOR_CLEAR)
            c.rectangle(u-PAD, v-PAD, PAD*2, PAD*2)
            c.fill()
            c.set_operator(cairo.OPERATOR_OVER)
        if visible:
            paint(c, x, y, press, blink, gaze, body, read)
        surface.flush()
        surface.finish()
        w.send(self.surface, 1, uint(slot['buffer'], 0, 0))
        for bounds in (self.last, frame):
            if bounds:
                w.send(self.surface, 2, uint(bounds[0]-PAD, bounds[1]-PAD, PAD*2, PAD*2))
        self.mask(x, y, press, visible, body)
        w.send(self.surface, 6)
        self.last = slot['last'] = frame
        slot['busy'] = True

    def close(self):
        w = self.wire
        w.handlers[self.layer] = None
        self.mask()
        w.send(self.surface, 1, uint(0, 0, 0))
        w.send(self.surface, 6)
        w.send(self.layer, 7)
        w.send(self.surface, 0)
        for slot in self.buffers:
            w.handlers[slot['buffer']] = None
            w.send(slot['buffer'], 0)
            slot['pixels'].close()


def active_rectangle(m):
    w, h = m['width'], m['height']
    if m['transform'] % 2:
        w, h = h, w
    return m['x'], m['y'], round(w/m['scale']), round(h/m['scale'])


def intersection(a, b):
    x, y = max(a[0], b[0]), max(a[1], b[1])
    w = min(a[0]+a[2], b[0]+b[2]) - x
    h = min(a[1]+a[3], b[1]+b[3]) - y
    if w > 0 and h > 0:
        return x, y, w, h


def practice_title(title, token):
    if not re.fullmatch('[a-f0-9]{32}', token):
        return False
    marker = '[Kattnip-' + token + ']'
    return title.endswith((marker, marker + ' - Brave', marker + ' – Brave'))


def practice_window(active, token):
    """Only the paired local client receives the temporary per-session marker."""
    accepted = {'brave', 'brave-browser', 'brave-browser-stable'}
    if (active.get('class', '').lower() not in accepted
            or active.get('initialClass', '').lower() not in accepted):
        return False
    return practice_title(active.get('title', ''), token)


def geometry(active, monitors, clients, pid, identity, practice=''):
    """Keep Code identity pinned even when the paired browser is in front."""
    if practice:
        if (not identity or not practice_window(active, practice)
                or not any(c.get('pid') == pid and c.get('class') == 'code'
                           and (c.get('address'),c.get('stableId')) == identity for c in clients)):
            return
        pid = active.get('pid')
    elif active.get('pid') != pid or active.get('class') != 'code' or active.get('initialClass') != 'code':
        return
    if (not pid or not active.get('stableId')
            or active.get('hidden') or not active.get('mapped') or not active.get('visible')
            or not active.get('acceptsInput') or active.get('focusHistoryID') != 0):
        return
    key = (active['address'], active['stableId'])
    if not practice and identity and identity != key:
        return
    area = (*active['at'], *active['size'])
    workspace = active['workspace']['id']
    if min(area[2:]) < 2*PAD or not any(
        c.get('address') == key[0] and c.get('stableId') == key[1] and
        c['pid'] == pid and (*c['at'], *c['size']) == area and c.get('focusHistoryID') == 0
        for c in clients):
        return
    involved, owns_monitor = {}, False
    for m in monitors:
        if (m.get('disabled') or not m.get('dpmsStatus') or
                m.get('mirrorOf') not in (None,'','none')):
            continue
        region = active_rectangle(m)
        if not intersection(region, area):
            continue
        if m['id'] == active['monitor']:
            owns_monitor = True
            current = m['specialWorkspace'].get('id') or m['activeWorkspace']['id']
            if not m['focused'] or workspace != current:
                return
        involved[m['name']] = region
    if not owns_monitor:
        return
    # Clip windows partially outside the output layout. A seam between
    # monitors is traversable. A gap in the layout cannot host a pet.
    pieces = [intersection(area, v) for v in involved.values()]
    left, top = min(p[0] for p in pieces), min(p[1] for p in pieces)
    area = (left, top, max(p[0]+p[2] for p in pieces)-left,
            max(p[1]+p[3] for p in pieces)-top)
    if min(area[2:]) < 2*PAD or not any(min(p[2:]) >= 2*PAD for p in pieces):
        return
    # Reject overlays by floating or pinned windows. Tiled windows behind a
    # fullscreen client and tiles behind the foreground floating window are safe.
    workspaces = {workspace}
    for m in monitors:
        workspaces.add(m['activeWorkspace']['id'])
        workspaces.add(m['specialWorkspace'].get('id'))
    for c in clients:
        if not c["pinned"] and c["workspace"]["id"] not in workspaces:
            continue
        if c['address'] == key[0] or not c.get('visible') or c.get('hidden') or not c.get('mapped'):
            continue
        if c['floating'] or c['pinned'] or not (active['floating'] or active['fullscreen']):
            if intersection(area, (*c['at'], *c['size'])):
                return
    return key, area, involved


class Control:
    """Each down/up pair has exactly one outcome, regardless of pointer speed."""
    def __init__(self):
        self.down = None
        self.dragged = False

    def press(self, coord, center):
        self.down = coord, center
        self.dragged = False

    def motion(self, coord):
        if self.down:
            (sx, sy), (cx, cy) = self.down
            dx, dy = coord[0]-sx, coord[1]-sy
            if self.dragged or math.hypot(dx, dy) >= 5:
                self.dragged = True
                return cx+dx, cy+dy

    def cancel(self):
        self.down = None

    def release(self):
        click = bool(self.down and not self.dragged)
        self.cancel()
        return click


def point(area, uv):
    return tuple(area[i]+PAD+round((area[i+2]-2*PAD)*uv[i]) for i in range(2))


def clamp(area, xy):
    return tuple(max(0, min(1, (xy[i]-area[i]-PAD) / max(1,area[i+2]-2*PAD))) for i in range(2))


def visible_point(current, uv):
    _, area, involved = current
    x, y = point(area, uv)
    if len(involved) == 1:
        return x, y
    box = (x-PAD, y-PAD, 2*PAD, 2*PAD)
    cover = [intersection(box, v) for v in involved.values()]
    if sum(p[2]*p[3] for p in cover if p) == (2*PAD)**2:
        return x, y
    pieces = [intersection(area, v) for v in involved.values()]
    return min((point(p, clamp(p,(x,y))) for p in pieces if min(p[2:]) >= 2*PAD),
               key=lambda pt:math.hypot(x - pt[0], y - pt[1]))


def chirp():
    if not os.access('/usr/bin/pw-play', os.X_OK):
        return
    # Brief, low-volume confirmation. A drag or interrupted gesture never plays.
    try:
        tone = array.array('h', (int(570*math.sin(.063*i + .000006*i*i)*math.sin(math.pi*i/4800)**2)
                                for i in range(4800)))
        player = subprocess.Popen(['/usr/bin/pw-play','--raw','--rate=48000','--channels=1',
                                   '--format=s16','-'], stdin=subprocess.PIPE,
                                  stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
        player.stdin.write(tone.tobytes())
        player.stdin.close()
    except OSError:
        pass

class Pursuit:
    """A soft spring tracks an offset point. Entering the catch zone parks it."""
    def __init__(self):
        self.cursor = self.last = self.position = None
        self.velocity = (0., 0.)
        self.caught = self.parked = False
        self.side = [0, 0]

    def park(self, manual=False):
        self.position = self.last = None
        self.velocity = (0., 0.)
        self.parked = manual

    def step(self, current, uv, now, held, still):
        point = visible_point(current, uv)
        if held or still or not self.cursor or self.parked:
            self.park(self.parked)
            return uv
        x, y = self.cursor
        left, top, width, height = area = current[1]
        if not (left <= x < left+width and top <= y < top+height):
            self.park()
            return uv
        distance = math.dist(point, self.cursor)
        # Once settled, stop chasing as soon as a deliberate approach starts.
        # A 44 px threshold alone allowed a 75 ms sample to move the target
        # out from under a slower click.
        near_rest = math.hypot(*self.velocity) < 30
        if distance <= (106 if self.caught else 84 if near_rest else 44):
            self.caught = True
            self.park()
            return uv
        self.caught = False
        # Leave the editor line, pointer and nearby controls clear. Flip
        # toward the interior at a workbench edge, including negative origins.
        offset = []
        for i, (coord, low, extent, gap) in enumerate((
                (x, left, width, 78), (y, top, height, 55))):
            # Approach from the current side so the drop never sweeps through
            # a stationary cursor and mistakes its own motion for a click.
            if not self.side[i]:
                self.side[i] = 1 if point[i] >= coord else -1
            if extent < 2*(gap+PAD):
                self.side[i] = 1 if coord < low + extent/2 else -1
            elif coord-low < gap+PAD:
                self.side[i] = 1
            elif low+extent-coord < gap+PAD:
                self.side[i] = -1
            offset.append(coord + self.side[i]*gap)
        target = visible_point(current, clamp(area, offset))
        dt = max(.001, min(.055, now-self.last)) if self.last is not None else 1/60
        self.last = now
        self.position = self.position or point
        if math.dist(target, self.position) < 5 and math.hypot(*self.velocity) < 32:
            self.park()
            return uv
        # Closed form of a critically damped spring; stable after dropped frames.
        rate, decay = 13, math.exp(-13*dt)
        next_point, next_velocity = [], []
        for p, v, goal in zip(self.position, self.velocity, target):
            delta = p-goal
            impulse = v + rate*delta
            next_point.append(goal+(delta+impulse*dt)*decay)
            next_velocity.append((v-rate*impulse*dt)*decay)
        self.position, self.velocity = next_point, next_velocity
        return clamp(area, self.position)


class Companion:
    def __init__(self, main_pid):
        self.pid = main_pid
        runtime = Path(os.environ['XDG_RUNTIME_DIR'])
        info = runtime.stat()
        require(info.st_uid == os.getuid() and not info.st_mode & 0o077)
        self.hypr = runtime/'hypr'/os.environ['HYPRLAND_INSTANCE_SIGNATURE']
        self.events = unix(self.hypr/'.socket2.sock')
        self.claim = os.open(runtime/NAMESPACE,
                             os.O_CREAT | os.O_RDONLY | os.O_NOFOLLOW | os.O_CLOEXEC, 0o600)
        info = os.fstat(self.claim)
        require(stat.S_ISREG(info.st_mode) and info.st_uid == os.getuid() and info.st_nlink == 1)
        self.wire = Wire(runtime)
        self.wire.invalidate = self.invalidate
        self.wire.handlers[self.wire.pointer] = self.pointer
        self.identity = self.current = self.candidate = None
        self.practice = ''
        self.origin = None
        self.held = False
        self.pursuit = Pursuit()
        self.cursor_peer = None
        self.cursor_at = 0
        self.cursor_data = b''
        self.views = {}
        self.control = Control()
        self.jelly = Jelly()
        self.uv = (.145, .102)
        self.entered = self.coord = None
        self.probe_at = self.frame_at = self.rebound = self.began = 0
        self.still, self.mute, self.busy = True, True, False
        self.focused = False
        self.input = self.lines = b''
        self.ready = False
        self.serial = self.epoch = 0

    def query(self, name):
        with unix(self.hypr/'.socket.sock') as sock:
            sock.sendall(b'j/' + name)
            data = bytearray()
            while chunk := sock.recv(65536):
                data.extend(chunk)
                require(len(data) < 4194304)
            return json.loads(data)

    def sample(self):
        if self.wire.locked or not self.focused and not (self.practice and self.identity):
            return
        active = self.query(b'activewindow')
        # Code's window-state notification can lag the compositor in either
        # direction. After identifying Code, trust only the exact original
        # window or the paired local page while that Code window still exists.
        scope = self.practice if self.identity and practice_window(active, self.practice) else ''
        if not scope and (active.get('class') != 'code' or active.get('pid') != self.pid):
            return
        return geometry(active, self.query(b'monitors'), self.query(b'clients'),
                        self.pid, self.identity, scope)

    def title_changed(self, event, payload):
        owner = self.current or self.candidate
        if not owner or owner[0] == self.identity:
            return
        address, _, title = payload.partition(b',')
        if address.removeprefix(b'0x') != owner[0][0].encode().removeprefix(b'0x'):
            return
        if event == b'windowtitlev2':
            valid = practice_title(title.decode('utf-8', 'replace'), self.practice)
        else:
            # The legacy event carries only an address. Check the active page
            # without saving a title or resetting an unchanged authorized layer.
            active = self.query(b'activewindow')
            valid = ((active.get('address'),active.get('stableId')) == owner[0] and
                     practice_window(active, self.practice))
        if not valid:
            self.invalidate()

    def close_cursor(self):
        if self.cursor_peer:
            self.cursor_peer.close()
            self.cursor_peer = None
        self.cursor_data = b''

    def tracking(self):
        return (self.current and not self.wire.locked and not self.still
                and not self.control.down and not self.pursuit.parked and not self.entered)

    def cursor_request(self, now):
        # One small, bounded, asynchronous request at a time. No subprocess,
        # no desktop-wide pointer hook, no coordinate history or host IPC.
        self.cursor_peer = unix(self.hypr/'.socket.sock')
        self.cursor_peer.setblocking(False)
        require(self.cursor_peer.send(b'j/cursorpos') == 11)
        self.cursor_at = now + .25

    def cursor_reply(self, now):
        part = self.cursor_peer.recv(256)
        if part:
            self.cursor_data += part
            require(len(self.cursor_data) < 256)
            return
        data = json.loads(self.cursor_data)
        self.close_cursor()
        xy = (data['x'], data['y'])
        require(all(isinstance(x,(int,float)) and abs(x) <= 65535 for x in xy))
        # Poll less when idle. The spring runs independently of the IPC rate.
        self.cursor_at = now + (.16 if xy == self.pursuit.cursor else .075)
        self.pursuit.cursor = xy
        if not self.ready and self.held and not self.still and self.origin is None:
            # The Wayland webview can report window-relative screenX/screenY.
            # Anchor the bead once, in native logical coordinates, before paint.
            self.origin = (xy[0], xy[1]-36)
            self.uv = clamp(self.current[1], self.origin)

    def invalidate(self):
        self.cancel()
        self.close_cursor()
        parked = self.pursuit.parked
        self.pursuit = Pursuit()
        self.pursuit.parked = parked
        self.entered = self.coord = self.current = self.candidate = None
        self.rebound = 0
        self.jelly = Jelly()
        for view in self.views.values():
            view.close()
        self.views.clear()
        fcntl.flock(self.claim, fcntl.LOCK_UN)
        self.probe_at = monotonic() + .035

    def check(self):
        sample = self.sample()
        now = monotonic()
        if sample != self.current:
            if self.current is not None:
                self.invalidate()
            if sample is not None and self.candidate == sample:
                try:
                    fcntl.flock(self.claim, fcntl.LOCK_EX | fcntl.LOCK_NB)
                except BlockingIOError:
                    self.probe_at = now + .08
                    return
                self.current = sample
                if self.identity is None:
                    self.identity = sample[0]
                if self.origin is not None and not self.ready:
                    self.uv = clamp(sample[1], self.origin)
                self.views = {name:OutputPet(self.wire,name) for name in sample[2]}
                self.frame_at = now
            else:
                self.candidate = sample
                self.probe_at = now + .035
                return
        # Hyprland has no event for each intermediate tile drag. Sample the
        # IPC snapshot slowly while attached, plus immediate event invalidations.
        self.probe_at = now + (.25 if self.current else .5)

    def cancel(self):
        if self.control.down:
            output(f'cancel {self.epoch} {self.serial}')
        self.control.cancel()
        self.frame_at = 0

    def pointer(self, op, data):
        if not self.current:
            return
        if op == 0:
            serial, surface, x, y = struct.unpack('IIii', data)
            self.entered = next((n for n, p in self.views.items() if p.surface == surface), None)
            if self.entered:
                self.wire.send(self.wire.cursor, 1, uint(serial, 16))
        elif op == 1:
            self.entered = self.coord = None
            self.cancel()
            return
        elif not self.entered:
            return
        elif op == 2:
            _,x,y = struct.unpack('Iii', data)
        elif op == 3:
            serial, _, button, state = struct.unpack('IIII', data)
            if button != 272 or self.coord is None or self.sample() != self.current:
                self.cancel()
                return
            self.frame_at = 0
            if state == 1:
                self.cancel()
                self.control.press(self.coord, visible_point(self.current,self.uv))
                self.began = monotonic()
                self.serial += 1
                output(f'press {self.epoch} {self.serial}')
            elif self.control.down:
                result = 'click' if self.control.release() else 'cancel'
                self.pursuit.caught = True
                self.rebound = monotonic()
                output(f'{result} {self.epoch} {self.serial}')
            return
        else:
            return
        if self.entered:
            left, top, *_ = self.current[2][self.entered]
            self.coord = (x/256+left, y/256+top)
            self.pursuit.cursor = self.coord
            moved = self.control.motion(self.coord)
            if moved:
                self.uv = clamp(self.current[1], moved)
            self.frame_at = 0

    def paint(self, now):
        self.frame_at = now + 1/60
        if (not self.ready and all(v.configured for v in self.views.values())
                and (not self.held or self.origin or self.pursuit.cursor or self.still)):
            output('ready 15')
            self.ready = True
        if not self.ready or self.held:
            return
        before = self.uv
        self.uv = self.pursuit.step(self.current, self.uv, now,
                                    bool(self.control.down or self.entered), self.still)
        x,y = visible_point(self.current,self.uv)
        press = 0
        blink = 0
        gaze = (0,0)
        gaze_at = self.coord or self.pursuit.cursor
        if gaze_at is not None and not self.still:
            gaze = tuple(max(-1,min(1,delta/74)) for delta in (gaze_at[0]-x, gaze_at[1]-y))
        if not self.still:
            if self.control.down:
                press = min(1,(now-self.began)/.065)
            elif now-self.rebound < .34:
                t = (now-self.rebound)/.34
                press = math.cos(math.pi*t)*(1-t*t)**2
            if self.busy and self.pursuit.cursor is None:
                gaze = (.6*math.sin(now*5), .5)
            blink = max(0, 1-abs(now%4.5-2)/.11, min(1,2*press))
        gaze, body = self.jelly.step(now, (x,y), gaze, bool(self.control.down and self.control.dragged or before != self.uv), self.still)
        for name, view in self.views.items():
            left,top,*_ = self.current[2][name]
            view.render(x-left,y-top,round(press,2),round(blink,2),gaze,body,int(self.busy))

    def handle(self, command):
        if command.startswith(b'practice '):
            marker = command[9:].decode('ascii')
            require(marker == '-' or re.fullmatch('[0-9a-f]{32}', marker))
            self.practice = '' if marker == '-' else marker
            owner = self.current or self.candidate
            if owner and owner[0] != self.identity:
                self.invalidate()
        elif command == b'hold' or command.startswith(b'hold '):
            bits = command.split()[1:]
            require(not self.ready and len(bits) in (0,2))
            if bits:
                self.origin = tuple(map(int,bits))
                require(all(abs(c) <= 65535 for c in self.origin))
            self.held = True
        elif command == b'present':
            require(self.ready)
            self.held = False
            self.origin = None
            self.frame_at = 0
        elif command in (b'up', b'down', b'left', b'right', b'reset'):
            self.cancel()
            self.pursuit.park(manual=command != b'reset')
            if command == b'reset':
                self.uv = (.145,.102)
            elif self.current:
                area = self.current[1]
                x,y = visible_point(self.current,self.uv)
                self.uv = clamp(area,(x+24*((command==b'right')-(command==b'left')),
                                      y+24*((command==b'down')-(command==b'up'))))
        elif command == b'sound':
            if self.current and not self.mute:
                chirp()
        else:
            bits = command.split()
            require(len(bits) == 6 and bits[0] == b'15' and bits[1].isdigit()
                    and all(n in (b'0',b'1') for n in bits[2:]))
            epoch = int(bits[1])
            self.focused, self.mute, self.still, self.busy = [n == b'1' for n in bits[2:]]
            if self.epoch != epoch:
                self.invalidate()
                self.epoch = epoch
            self.frame_at = 0

    def withdraw(self):
        # The compositor can animate the last buffer after layer destruction.
        # Remove input first, then present a blank buffer before disconnecting.
        self.control.cancel()
        self.entered = self.coord = self.current = None
        for view in self.views.values():
            view.mask()
            self.wire.send(view.surface, 6)
        deadline = monotonic() + .09
        while self.views:
            for view in self.views.values():
                if view.configured and view.last:
                    view.render(-PAD-1, 0, 0, 0, (0, 0), REST, 0)
            # If both buffers were busy, consume wl_buffer.release and retry.
            remaining = deadline - monotonic()
            if remaining <= 0 or not select.select([self.wire.socket], [], [], remaining)[0]:
                break
            self.wire.dispatch()

    def run(self):
        while True:
            now = monotonic()
            timeout = min(self.probe_at, self.frame_at if self.current else now + 1)
            watch = [0, self.events, self.wire.socket]
            if self.tracking():
                if self.cursor_peer:
                    watch.append(self.cursor_peer)
                timeout = min(timeout, self.cursor_at)
            else:
                self.close_cursor()
            readers,_,_ = select.select(watch,[],[],max(0,timeout-now))
            if 0 in readers:
                chunk = os.read(0,4096)
                if not chunk:
                    self.withdraw()
                    return
                self.input += chunk
                while b'\n' in self.input:
                    line,self.input = self.input.split(b'\n',1)
                    require(len(line) <= 64)
                    self.handle(line)
                require(len(self.input) <= 64)
            if self.events in readers:
                chunk = self.events.recv(65536)
                require(chunk)
                self.lines += chunk
                while b'\n' in self.lines:
                    line,self.lines = self.lines.split(b'\n',1)
                    event, _, payload = line.partition(b'>>')
                    if event in (b'windowtitlev2', b'windowtitle'):
                        self.title_changed(event, payload)
                    if event in (b'activewindowv2', b'workspacev2', b'fullscreen',
                                 b'focusedmonv2', b'monitoraddedv2', b'monitorremoved',
                                 b'activespecialv2', b'movewindowv2', b'changefloatingmode',
                                 b'pin', b'openwindow', b'closewindow'):
                        self.invalidate()
                require(len(self.lines)<65536)
            if self.wire.socket in readers:
                self.wire.dispatch()
            now = monotonic()
            if now >= self.probe_at:
                self.check()
            if self.tracking():
                if self.cursor_peer in readers:
                    self.cursor_reply(now)
                elif now >= self.cursor_at:
                    self.close_cursor()
                    self.cursor_request(now)
            if self.current and now >= self.frame_at:
                self.paint(now)


def parent_main():
    # The utility host and its parent must be the same installed Code executable.
    parent = Path('/proc')/str(os.getppid())
    main = (parent/'stat').read_text().rsplit(')',1)[1].split()[1]
    host = (parent/'exe').resolve(strict=True)
    require(host.name == 'code' and host == (Path('/proc')/main/'exe').resolve(strict=True))
    return int(main)


if __name__ == '__main__':
    try:
        Companion(parent_main()).run()
    except Exception:
        # Do not emit tracebacks, paths, window titles or pipe contents.
        sys.exit(1)
