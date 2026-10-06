"""Minimal GLB reader (numpy) for the contact sheets: triangles, attributes and embedded images."""
import json, struct
import numpy as np

_DT = {5126: np.float32, 5125: np.uint32, 5123: np.uint16, 5121: np.uint8}
_N = {'SCALAR': 1, 'VEC2': 2, 'VEC3': 3, 'VEC4': 4}


def read(path):
    data = open(path, 'rb').read()
    jl = struct.unpack_from('<I', data, 12)[0]
    js = json.loads(data[20:20 + jl])
    bl = struct.unpack_from('<I', data, 20 + jl)[0]
    bin_ = data[28 + jl:28 + jl + bl]

    def acc(i):
        a = js['accessors'][i]; bv = js['bufferViews'][a['bufferView']]
        off = bv.get('byteOffset', 0) + a.get('byteOffset', 0)
        n = a['count'] * _N[a['type']]
        arr = np.frombuffer(bin_, _DT[a['componentType']], n, off)
        return arr.reshape(a['count'], _N[a['type']]) if _N[a['type']] > 1 else arr

    prims = []
    for m in js['meshes']:
        for p in m['primitives']:
            at = p['attributes']
            prims.append(dict(index=acc(p['indices']).astype(np.int64), pos=acc(at['POSITION']), uv=acc(at['TEXCOORD_0']),
                              vid=acc(at['_VID']).astype(np.int64), material=p.get('material')))
    images = []
    for img in js.get('images', []):
        bv = js['bufferViews'][img['bufferView']]
        o = bv.get('byteOffset', 0)
        images.append((img.get('mimeType', 'image/png'), bin_[o:o + bv['byteLength']]))
    return js, prims, images


def vat(path, frame_count, vertex_count, width):
    rpf = -(-vertex_count // width)
    a = np.fromfile(path, '<f2').astype(np.float32).reshape(frame_count, rpf * width, 4)
    return a[:, :vertex_count, :3]
