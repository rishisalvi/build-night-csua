[out:json][timeout:120];
(
  way["highway"~"^(footway|path|pedestrian|steps|living_street|residential|tertiary|secondary|primary|unclassified|service|cycleway|corridor)$"](37.860,-122.275,37.884,-122.243);
);
(._;>;);
out body qt;
(
  node["amenity"="bench"](37.860,-122.275,37.884,-122.243);
  node["leisure"="picnic_table"](37.860,-122.275,37.884,-122.243);
  node["traffic_calming"](37.860,-122.275,37.884,-122.243);
  node["barrier"](37.860,-122.275,37.884,-122.243);
);
out body qt;
(
  nwr["building"]["name"](37.860,-122.275,37.884,-122.243);
  nwr["amenity"]["name"](37.860,-122.275,37.884,-122.243);
  nwr["tourism"]["name"](37.860,-122.275,37.884,-122.243);
  nwr["leisure"]["name"](37.860,-122.275,37.884,-122.243);
);
out center tags qt;
