export const jobs = {
"smoke": {"builds": ["lead"], "cases": [{"label": "field", "shots": true, "takes": [["lead", "all"], ["lead", "rockFlat"], ["lead", "rockShapeOnly"]]}, {"label": "t", "rounds": 1, "count": 1, "takes": [["lead", "all"], ["lead", "noRocks"], ["lead", "rock1look"]]}]},
"s2": {"builds": ["base"], "cases": [{"label": "field", "shots": true, "takes": [["base", "all"], ["base", "noRocks"]]}]},
"ablate1": {"builds": ["lead", "base", "rocks"], "cases": [{"label": "desk1", "rounds": 24, "count": 4, "takes": [["lead", "all"], ["base", "all"], ["rocks", "all"], ["lead", "noRocks"], ["base", "noRocks"], ["lead", "noRockShadow"], ["lead", "noLines"], ["lead", "noFloor"], ["lead", "noFloorLights"], ["lead", "noMesh"]]}, {"label": "desk1rock", "rounds": 24, "count": 4, "takes": [["lead", "all"], ["lead", "noRocks"], ["lead", "rock1look"], ["lead", "rockFlat"], ["lead", "rockShapeOnly"], ["lead", "rockNoEdges"], ["lead", "rockNoChip"], ["lead", "rockNoNoise"]]}]},
"ablate2": {"builds": ["lead", "base"], "cases": [{"label": "dense", "frame": {"extra": 60}, "rounds": 16, "count": 3, "takes": [["lead", "all"], ["base", "all"], ["lead", "noRocks"], ["base", "noRocks"], ["lead", "rock1look"], ["lead", "rockFlat"]]}, {"label": "retina", "dpr": 2, "samples": 0, "rounds": 16, "count": 2, "takes": [["lead", "all"], ["base", "all"], ["lead", "noRocks"], ["base", "noRocks"], ["lead", "rock1look"], ["lead", "noFloor"]]}]},
"shots1": {"builds": ["lead", "new"], "cases": [{"label": "field", "shots": true, "takes": [["lead", "all"], ["new", "all"]]}]},
"cmp1": {"builds": ["lead", "new", "base"], "cases": [{"label": "desk", "rounds": 24, "count": 4, "takes": [["lead", "all"], ["new", "all"], ["base", "all"], ["lead", "noRocks"]]}, {"label": "dense", "frame": {"extra": 60}, "rounds": 16, "count": 3, "takes": [["lead", "all"], ["new", "all"], ["base", "all"], ["lead", "noRocks"]]}, {"label": "retina", "dpr": 2, "samples": 0, "rounds": 16, "count": 2, "takes": [["lead", "all"], ["new", "all"], ["base", "all"], ["lead", "noRocks"], ["lead", "noLines"]]}]},

"abl3": {"builds": ["lead", "new"], "cases": [{"label": "rock", "rounds": 16, "count": 4, "takes": [["lead", "all"], ["new", "all"], ["lead", "noRocks"], ["new", "n1"], ["new", "n2"], ["new", "n4"], ["new", "nFar"], ["new", "nFresh"], ["new", "n1NoEdges"], ["new", "n1NoChip"], ["lead", "rock1look"]]}, {"label": "line", "rounds": 16, "count": 4, "takes": [["lead", "noRocks"], ["lead", "noLines"], ["lead", "all"], ["lead", "lineNoLights"], ["lead", "lineNoFloor"], ["lead", "lineGone"]]}]},
"abl3s": {"builds": ["lead", "new"], "cases": [{"label": "rock", "rounds": 1, "count": 1, "takes": [["new", "all"], ["new", "n1"], ["lead", "lineGone"]]}]},
"wreck":{"builds":["lead","new"],"cases":[{"label":"wreck","shots":true,"frame":{"wrecks":true},"takes":[["lead","all"],["new","all"],["lead","twin"],["new","twin"]]}]},
"cmp2":{"builds":["lead","new","base"],"cases":[
 {"label":"desk","rounds":24,"count":4,"takes":[["lead","all"],["new","all"],["base","all"],["lead","noRocks"],["new","noRocks"],["new","noLines"],["new","noFloor"]]},
 {"label":"dense","frame":{"extra":60},"rounds":16,"count":3,"takes":[["lead","all"],["new","all"],["base","all"],["new","noRocks"]]},
 {"label":"retina","dpr":2,"samples":0,"rounds":16,"count":2,"takes":[["lead","all"],["new","all"],["base","all"],["new","noRocks"]]}]},
"cmp3":{"builds":["lead","new","base"],"cases":[
 {"label":"desk","rounds":24,"count":4,"takes":[["lead","all"],["new","all"],["base","all"],["lead","noRocks"],["new","noRocks"],["new","noLines"],["new","noFloor"]]},
 {"label":"dense","frame":{"extra":60},"rounds":16,"count":3,"takes":[["lead","all"],["new","all"],["base","all"],["new","noRocks"]]},
 {"label":"retina","dpr":2,"samples":0,"rounds":16,"count":2,"takes":[["lead","all"],["new","all"],["base","all"],["new","noRocks"]]}]},
"gold":{"builds":["lead","new"],"cases":[{"label":"gold","shots":true,"frame":{"wrecks":true,"plain":true},"takes":[["lead","all"],["new","all"]]}]},
};
