Face crops for the hall-ticket tests, derived from three photos of the COCO 2017 validation set
(cocodataset.org; Flickr, CC BY 2.0) that are already in client/test-assets/phone (see the
ATTRIBUTION.md there): 000000286523.jpg (p1), 000000537991.jpg (p2), 000000345356.jpg (p3).
pN-profile.jpg: 320×320 portrait crop used as the saved profile photograph.
pN-liveK.jpg: differently cropped/scaled/lit 640×480 frames used as "live webcam" frames.
Note: p1's live frames are derived from the SAME photo as its profile picture (no second photo
of these people exists in the set), so they test the pipeline, not cross-photo accuracy; the
cross-photo measurement is described in README §3.
